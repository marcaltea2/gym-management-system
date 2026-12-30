import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { SignOptions } from 'jsonwebtoken';
import { PrismaService } from '../database/prisma.service.js';
import type { RegisterDto } from './dto/register.dto.js';
import type { LoginDto } from './dto/login.dto.js';
import type { JwtPayload } from './interfaces/jwt-payload.interface.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { PinoLogger } from 'nestjs-pino';
import { AuditAction } from '../generated/prisma/enums.js';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly logger: PinoLogger,
    private readonly auditlog: AuditLogService,
  ) {
    this.logger.setContext(AuthService.name);
  }

  // ---------------------------------------
  // REGISTER
  // ---------------------------------------

  async register(
    dto: RegisterDto,
    metadata: {
      ipAddress?: string;
      userAgent?: string;
    },
  ) {
    const email = dto.email.trim().toLowerCase();

    this.logger.info({ email }, 'Registration attempt');

    const existingUser = await this.prisma.user.findUnique({
      where: { email },
    });

    if (existingUser) {
      this.logger.warn(
        { email },
        'Registration failed: email is already registered',
      );

      await this.auditlog.log({
        action: AuditAction.CREATE,
        entityType: 'User',
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
        newValues: {
          status: 'FAILED',
          reason: 'EMAIL_ALREADY_REGISTERED',
        },
      });

      throw new ConflictException('Email is already registered');
    }

    const passwordHash = await argon2.hash(dto.password);

    const user = await this.prisma.user.create({
      data: {
        email,
        passwordHash,
        firstName: dto.firstName,
        lastName: dto.lastName,
        platformRole: 'USER',
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        platformRole: true,
        status: true,
        createdAt: true,
      },
    });

    this.logger.info(
      {
        userId: user.id,
        email: user.email,
      },
      'Registration successful: account created',
    );

    await this.auditlog.log({
      userId: user.id,
      action: AuditAction.CREATE,
      entityType: 'User',
      entityId: user.id,
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent,
      newValues: {
        status: 'SUCCESS',
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        platformRole: user.platformRole,
      },
    });

    return {
      message: 'Account registered successfully',
      user,
    };
  }

  // ---------------------------------------
  // LOGIN
  // ---------------------------------------

  async login(
    dto: LoginDto,
    metadata: {
      ipAddress?: string;
      userAgent?: string;
    },
  ) {
    const email = dto.email.trim().toLowerCase();

    this.logger.info({ email }, 'Login attempt');

    const user = await this.prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      this.logger.warn({ email }, 'Login failed: user not found');

      await this.auditlog.log({
        action: AuditAction.LOGIN,
        entityType: 'Authentication',
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
        newValues: {
          status: 'FAILED',
          reason: 'USER_NOT_FOUND',
        },
      });

      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.status !== 'ACTIVE') {
      this.logger.warn(
        {
          userId: user.id,
          status: user.status,
        },
        'Login failed: account is not active',
      );

      await this.auditlog.log({
        userId: user.id,
        action: AuditAction.LOGIN,
        entityType: 'User',
        entityId: user.id,
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
        newValues: {
          status: 'FAILED',
          reason: 'ACCOUNT_INACTIVE',
        },
      });

      throw new UnauthorizedException('Account is not active');
    }

    const isPasswordValid = await argon2.verify(
      user.passwordHash,
      dto.password,
    );

    if (!isPasswordValid) {
      this.logger.warn({ userId: user.id }, 'Login failed: invalid password');

      await this.auditlog.log({
        userId: user.id,
        action: AuditAction.LOGIN,
        entityType: 'User',
        entityId: user.id,
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
        newValues: {
          status: 'FAILED',
          reason: 'INVALID_PASSWORD',
        },
      });

      throw new UnauthorizedException('Invalid email or password');
    }

    const sessionId = randomUUID();

    const payload: JwtPayload = {
      sub: user.id,
      sid: sessionId,
      jti: randomUUID(),
    };

    const accessToken = await this.jwtService.signAsync(payload);

    const refreshToken = await this.jwtService.signAsync(payload, {
      secret: this.configService.getOrThrow<string>('JWT_REFRESH_SECRET'),
      expiresIn: this.configService.getOrThrow<SignOptions['expiresIn']>(
        'JWT_REFRESH_EXPIRES_IN',
      ),
    });

    const refreshTokenHash = this.hashToken(refreshToken);
    const refreshExpiresAt = this.getTokenExpiration(refreshToken);

    await this.prisma.authSession.create({
      data: {
        id: sessionId,
        userId: user.id,
        tokenHash: refreshTokenHash,
        expiresAt: refreshExpiresAt,
      },
    });

    this.logger.info(
      {
        userId: user.id,
        sessionId,
        accessTokenExpiresIn: this.configService.getOrThrow(
          'JWT_ACCESS_EXPIRES_IN',
        ),
        refreshTokenExpiresAt: refreshExpiresAt,
      },
      'Login successful: authentication session created',
    );

    await this.auditlog.log({
      userId: user.id,
      action: AuditAction.LOGIN,
      entityType: 'User',
      entityId: user.id,
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent,
      newValues: {
        status: 'SUCCESS',
        sessionId,
      },
    });

    return {
      message: 'Login successful',
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        platformRole: user.platformRole,
      },
    };
  }

  // ---------------------------------------
  // REFRESH TOKEN
  // ---------------------------------------

  async refresh(refreshToken: string) {
    let payload: JwtPayload;

    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(refreshToken, {
        secret: this.configService.getOrThrow<string>('JWT_REFRESH_SECRET'),
      });
    } catch {
      this.logger.warn('Refresh failed: invalid or expired refresh token');

      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    const session = await this.prisma.authSession.findUnique({
      where: {
        id: payload.sid,
      },
      include: {
        user: true,
      },
    });

    if (
      !session ||
      session.userId !== payload.sub ||
      session.revokedAt ||
      session.expiresAt <= new Date() ||
      session.user.status !== 'ACTIVE'
    ) {
      this.logger.warn(
        {
          sessionId: payload.sid,
          userId: payload.sub,
        },
        'Refresh failed: invalid or expired session',
      );

      throw new UnauthorizedException('Invalid or expired session');
    }

    const incomingHash = this.hashToken(refreshToken);

    if (!this.compareHashes(session.tokenHash, incomingHash)) {
      await this.prisma.authSession.updateMany({
        where: {
          id: session.id,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
        },
      });

      this.logger.warn(
        {
          userId: session.userId,
          sessionId: session.id,
        },
        'Security event: refresh token reuse detected; session revoked',
      );

      throw new UnauthorizedException(
        'Refresh token reuse detected. Please log in again.',
      );
    }

    const newPayload: JwtPayload = {
      sub: session.userId,
      sid: session.id,
      jti: randomUUID(),
    };

    const newAccessToken = await this.jwtService.signAsync(newPayload);

    const newRefreshToken = await this.jwtService.signAsync(newPayload, {
      secret: this.configService.getOrThrow<string>('JWT_REFRESH_SECRET'),
      expiresIn: this.configService.getOrThrow<SignOptions['expiresIn']>(
        'JWT_REFRESH_EXPIRES_IN',
      ),
    });

    const newHash = this.hashToken(newRefreshToken);
    const newExpiresAt = this.getTokenExpiration(newRefreshToken);

    const updated = await this.prisma.authSession.updateMany({
      where: {
        id: session.id,
        userId: session.userId,
        tokenHash: session.tokenHash,
        revokedAt: null,
        expiresAt: {
          gt: new Date(),
        },
      },
      data: {
        tokenHash: newHash,
        expiresAt: newExpiresAt,
        lastUsedAt: new Date(),
      },
    });

    if (updated.count !== 1) {
      this.logger.warn(
        {
          userId: session.userId,
          sessionId: session.id,
        },
        'Refresh failed: token rotation conflict or token already used',
      );

      throw new UnauthorizedException('Refresh token has already been used');
    }

    this.logger.info(
      {
        userId: session.userId,
        sessionId: session.id,
      },
      'Refresh successful: tokens rotated',
    );

    return {
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
    };
  }

  // ---------------------------------------
  // LOGOUT
  // ---------------------------------------
  // ---------------------------------------
  // LOGOUT
  // ---------------------------------------

  async logout(
    userId: string,
    sessionId: string,
    metadata: {
      ipAddress?: string;
      userAgent?: string;
    },
  ) {
    const result = await this.prisma.authSession.updateMany({
      where: {
        id: sessionId,
        userId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });

    if (result.count === 1) {
      this.logger.info(
        {
          userId,
          sessionId,
        },
        'Logout successful: authentication session revoked',
      );

      await this.auditlog.log({
        userId,
        action: AuditAction.LOGOUT,
        entityType: 'AuthSession',
        entityId: sessionId,
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
        newValues: {
          status: 'SUCCESS',
          sessionId,
        },
      });
    } else {
      this.logger.warn(
        {
          userId,
          sessionId,
        },
        'Logout attempted: session was not found or already revoked',
      );

      await this.auditlog.log({
        userId,
        action: AuditAction.LOGOUT,
        entityType: 'AuthSession',
        entityId: sessionId,
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
        newValues: {
          status: 'FAILED',
          reason: 'SESSION_NOT_FOUND_OR_ALREADY_REVOKED',
          sessionId,
        },
      });
    }

    return {
      message: 'Logged out successfully',
    };
  }

  // ---------------------------------------
  // PRIVATE HELPERS
  // ---------------------------------------

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private compareHashes(storedHash: string, incomingHash: string): boolean {
    const stored = Buffer.from(storedHash, 'hex');
    const incoming = Buffer.from(incomingHash, 'hex');

    return (
      stored.length === incoming.length && timingSafeEqual(stored, incoming)
    );
  }

  private getTokenExpiration(token: string): Date {
    const decoded = this.jwtService.decode(token) as { exp?: number } | null;

    if (!decoded?.exp) {
      throw new Error('Refresh token expiration is missing');
    }

    return new Date(decoded.exp * 1000);
  }
}
