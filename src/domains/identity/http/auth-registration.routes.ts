import { smtpDeliveryEnabled } from '../../../platform/email/smtp-env.js';
import {randomBytes} from 'node:crypto';
import type {Request,Response} from 'express';
import { Router } from 'express';
import bcrypt from 'bcrypt';
import { signSessionToken } from '../../../platform/auth/jwt-secret.js';
import { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { findUserByEmail } from '../user-email-lookup.js';
import { isSystemNotificationEmailEnabled } from '../../notifications/notification-policy.service.js';
import { sendUserActivatedEmail } from '../../../platform/email/email.service.js';

const router = Router();

// Register endpoint - checks userSelfRegistrationEnabled setting
router.post('/register', (req,res)=>registerAccount(req,res));
export async function registerAccount(req:Request,res:Response, portalUrl?:string) {
  try {
    const { email, password, confirmPassword, fullName } = req.body as { 
      email?: string; 
      password?: string; 
      confirmPassword?: string;
      fullName?: string;
    };

    if (req.body.role!==undefined || req.body.globalRole!==undefined || typeof email!=='string' ||
        typeof password!=='string' || typeof fullName!=='string' || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) || email.length>254 || password.length>512) {
      return res.status(400).json({ success: false, message: 'Email and password are required' });
    }

    if (!fullName || fullName.trim().length === 0) {
      return res.status(400).json({ success: false, message: 'Full name is required' });
    }

    if (!confirmPassword) {
      return res.status(400).json({ success: false, message: 'Password confirmation is required' });
    }

    if (password !== confirmPassword) {
      return res.status(400).json({ success: false, message: 'Passwords do not match' });
    }

    // Validate password requirements
    if (password.length < 8) {
      return res.status(400).json({ success: false, message: 'Password must be at least 8 characters long' });
    }

    if (!/[a-z]/.test(password)) {
      return res.status(400).json({ success: false, message: 'Password must contain at least one lowercase letter' });
    }

    if (!/[A-Z]/.test(password)) {
      return res.status(400).json({ success: false, message: 'Password must contain at least one uppercase letter' });
    }

    if (!/[0-9]/.test(password)) {
      return res.status(400).json({ success: false, message: 'Password must contain at least one number' });
    }

    if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(password)) {
      return res.status(400).json({ success: false, message: 'Password must contain at least one special character' });
    }

    // Check if self-registration is enabled
    const settings = await prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: { userSelfRegistrationEnabled: true, customerSelfRegistrationEnabled:true, smtpEnabled:true, defaultTimezone: true },
    });

    if (!smtpDeliveryEnabled(settings?.smtpEnabled) || !(portalUrl?settings?.customerSelfRegistrationEnabled:settings?.userSelfRegistrationEnabled)) {
      return res.status(403).json({
        success: false,
        message: 'Self-registration is disabled. Please request access instead.',
      });
    }

    // Check if user already exists
    const existing = await findUserByEmail(email);

    if (existing) {
      if(portalUrl)return res.sendStatus(202);
      return res.status(409).json({ success: false, message: 'User with this email already exists' });
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);

    // Get default INTERNAL directory
    const localDir = await prisma.directory.findFirst({
      where: { type: 'INTERNAL', isDefault: true },
    });

    if (!localDir) {
      return res.status(500).json({ success: false, message: 'Default directory not found' });
    }

    const defaultTimezone = settings?.defaultTimezone || 'UTC';

    const emailSettings = await prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: { passwordTokenTTLHours: true, smtpEnabled: true },
    });

    const tokenTTLHours = emailSettings?.passwordTokenTTLHours || 48;
    const activationToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + tokenTTLHours);

    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email,
          fullName: fullName.trim(),
          timezone: defaultTimezone,
          password: hashedPassword,
          emailVerified: false,
          origin: 'SELF_REGISTERED',
          globalRole: portalUrl ? 'CUSTOMER' : 'USER',
        },
      });

      await tx.userDirectoryAccount.create({
        data: {
          userId: created.id,
          directoryId: localDir.id,
          username: email,
          isActive: true,
        },
      });

      await tx.passwordToken.create({
        data: {
          userId: created.id,
          token: activationToken,
          purpose: 'ACCOUNT_ACTIVATION',
          expiresAt,
          used: false,
        },
      });

      return created;
    });

    // Send activation email if SMTP is enabled
    let emailSent = false;
    if (smtpDeliveryEnabled(emailSettings?.smtpEnabled)) {
      const { sendActivationEmail } = await import('../../../platform/email/email.service.js');
      emailSent = await sendActivationEmail(email, activationToken, tokenTTLHours,portalUrl,portalUrl&&/^[A-Za-z0-9_-]{43}$/.test(req.body.state)?req.body.state:undefined);
      if (emailSent) {
        console.log(`[AUTH] Activation email sent to ${email}`);
      } else {
        console.warn(`[AUTH] Failed to send activation email to ${email}`);
      }
    } else {
      console.log(`[AUTH] SMTP not enabled - activation link: /activate/${activationToken}`);
    }

    console.log(`[AUTH] User self-registered (pending email verification): ${email}`);

    const { emitPlatformUserRegistered } = await import(
      '../../../platform/events/platform-product-event-emitters.js'
    );
    await prisma.$transaction((tx) => emitPlatformUserRegistered(tx, { userId: user.id }));

    if(portalUrl)return res.sendStatus(202);
    return res.json({
      success: true,
      message: 'Registration successful. Please check your email to confirm your account.',
      emailSent,
    });
  } catch (error) {
    console.error('Register error:', error);

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        if(portalUrl)return res.sendStatus(202);
        const target = error.meta?.target;
        const fields = Array.isArray(target) ? target : [];
        if (fields.includes('username') || fields.includes('directoryId')) {
          return res.status(409).json({
            success: false,
            message:
              'This email cannot be registered yet because a previous account still holds the login name. Try again shortly or contact your administrator.',
            code: 'DIRECTORY_USERNAME_RESERVED',
          });
        }
        return res.status(409).json({
          success: false,
          message: 'User with this email already exists',
          code: 'EMAIL_ALREADY_EXISTS',
        });
      }
    }

    res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
}

// Activate account with password (for admin-created accounts) or without password (for self-registered accounts)
router.post('/activate', (req,res)=>activateAccount(req,res));
export async function activateAccount(req:Request,res:Response, portalUrl?:string) {
  try {
    const { token, password } = req.body as {
      token?: string;
      password?: string;
    };

    if (typeof token!=='string'||!token) {
      return res.status(400).json({
        success: false,
        message: 'Token is required',
      });
    }

    // Find valid token
    const passwordToken = await prisma.passwordToken.findFirst({
      where: {
        token,
        purpose: 'ACCOUNT_ACTIVATION',
        used: false,
        expiresAt: { gte: new Date() },
      },
      include: {
        user: true,
      },
    });

    if (!passwordToken) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired activation token',
      });
    }

    const user = passwordToken.user;
    const updateData: any = { emailVerified: true };

    if (password) {
      if (password.length < 8) {
        return res.status(400).json({
          success: false,
          message: 'Password must be at least 8 characters long',
        });
      }
      
      if (user.password) {
        return res.status(400).json({
          success: false,
          message: 'This account already has a password. Please use the activation link directly.',
        });
      }

      const hashedPassword = await bcrypt.hash(password, 10);
      updateData.password = hashedPassword;
    } else {
      if (!user.password) {
        return res.status(400).json({
          success: false,
          message: 'Password is required for account activation',
        });
      }
    }

    const saved=await prisma.$transaction(async tx=>{
      const consumed=await tx.passwordToken.updateMany({where:{id:passwordToken.id,used:false,expiresAt:{gt:new Date()}},data:{used:true,usedAt:new Date()}});
      if(!consumed.count)return false;
      await tx.user.update({where:{id:passwordToken.userId},data:updateData});
      await tx.portalSession.deleteMany({where:{grant:{contact:{linkedUserId:passwordToken.userId}}}});
      return true;
    });
    if(!saved)return res.status(400).json({message:'This link is no longer available.'});

    console.log(`[AUTH] Account activated for user: ${user.email}`);

    try {
      const postActivateSettings = await prisma.instanceSettings.findUnique({
        where: { id: 'INSTANCE' },
        select: { smtpEnabled: true, notificationPolicy: true },
      });
      if (
        smtpDeliveryEnabled(postActivateSettings?.smtpEnabled) &&
        isSystemNotificationEmailEnabled(postActivateSettings?.notificationPolicy, 'USER_ACTIVATED')
      ) {
        if (user.email) {
          await sendUserActivatedEmail(user.email, user.fullName || user.email);
        }
        console.log(`[AUTH] USER_ACTIVATED email sent to ${user.email}`);
      }
    } catch (activatedEmailErr) {
      console.warn('[AUTH] USER_ACTIVATED email failed (activation still succeeded):', activatedEmailErr);
    }

    if(user.globalRole==='CUSTOMER'){
      if(user.email){
        const email=user.email.trim().toLowerCase();
        await prisma.$transaction(async tx=>{
          const contact=await tx.portalContact.upsert({where:{email},create:{email,linkedUserId:user.id,verifiedAt:new Date()},update:{}});
          if(!contact.linkedUserId&&!contact.disabledAt)await tx.portalContact.updateMany({where:{id:contact.id,linkedUserId:null},data:{linkedUserId:user.id,verifiedAt:new Date()}});
        });
      }
      return res.json({success:true,customer:true});
    }
    if(portalUrl)return res.json({success:true});
    // Generate JWT token for auto-login
    const jwtToken = signSessionToken(
      {
        userId: user.id,
        email: user.email,
        globalRole: user.globalRole,
      },
      '7d',
    );

    res.json({
      success: true,
      message: 'Account activated successfully',
      token: jwtToken,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        globalRole: user.globalRole,
        emailVerified: true,
      },
    });
  } catch (error) {
    console.error('Activate account error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

// Simple rate limiting store (in-memory, resets on server restart)
const resetAttempts = new Map<string, number[]>();

function checkRateLimit(email: string): boolean {
  const now = Date.now();
  const oneHourAgo = now - (60 * 60 * 1000);
  
  const attempts = resetAttempts.get(email) || [];
  const recentAttempts = attempts.filter(timestamp => timestamp > oneHourAgo);
  
  if (recentAttempts.length >= 3) {
    return false;
  }
  
  recentAttempts.push(now);
  resetAttempts.set(email, recentAttempts);
  return true;
}

// Forgot password endpoint - request password reset
router.post('/forgot-password', (req,res)=>recoverAccount(req,res));
export async function recoverAccount(req:Request,res:Response, portalUrl?:string) {
  try {
    const { email } = req.body as { email?: string };

    if (!email || !email.trim()) {
      return res.status(400).json({ success: false, message: 'Email is required' });
    }

    const normalizedEmail = email.trim().toLowerCase();

    // Check rate limit (3 attempts per hour)
    if (!checkRateLimit(normalizedEmail)) {
      return res.status(429).json({
        success: false,
        message: 'Too many password reset requests. Please wait before trying again.',
      });
    }

    // Find user by email
    const user = await findUserByEmail(normalizedEmail);

    // Always return success to prevent email enumeration
    if (!user) {
      if(portalUrl)return res.sendStatus(202);
      console.log(`[AUTH] Password reset requested for non-existent email: ${normalizedEmail}`);
      return res.json({
        success: true,
        message: 'If an account with that email exists, a password reset link has been sent.',
      });
    }

    // Get token TTL and SMTP settings
    const instanceSettings = await prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: {
        passwordTokenTTLHours: true,
        smtpEnabled: true,
      },
    });

    if (!smtpDeliveryEnabled(instanceSettings?.smtpEnabled)) {
      if(portalUrl)return res.sendStatus(202);
      console.log(`[AUTH] Password reset requested but SMTP not enabled for: ${normalizedEmail}`);
      return res.status(503).json({
        success: false,
        message: 'Password reset emails are not configured. Please contact your administrator.',
      });
    }

    const tokenTTLHours = instanceSettings?.passwordTokenTTLHours || 48;
    const resetToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + tokenTTLHours);

    // Invalidate any existing unused reset tokens for this user
    await prisma.passwordToken.updateMany({
      where: {
        userId: user.id,
        purpose: 'PASSWORD_RESET',
        used: false,
      },
      data: {
        used: true,
        usedAt: new Date(),
      },
    });

    // Create new reset token
    await prisma.passwordToken.create({
      data: {
        userId: user.id,
        token: resetToken,
        purpose: 'PASSWORD_RESET',
        expiresAt,
        used: false,
      },
    });

    // Send password reset email
    const { sendPasswordResetEmail } = await import('../../../platform/email/email.service.js');
    const emailSent = await sendPasswordResetEmail(normalizedEmail, resetToken, tokenTTLHours,portalUrl,portalUrl&&/^[A-Za-z0-9_-]{43}$/.test(req.body.state)?req.body.state:undefined);

    if(portalUrl)return res.sendStatus(202);
    if (emailSent) {
      console.log(`[AUTH] Password reset email sent to ${normalizedEmail}`);
      return res.json({
        success: true,
        message: 'If an account with that email exists, a password reset link has been sent.',
      });
    } else {
      console.warn(`[AUTH] Failed to send password reset email to ${normalizedEmail}`);
      return res.status(500).json({
        success: false,
        message: 'Failed to send password reset email. Please try again later.',
      });
    }
  } catch (error) {
    console.error('Forgot password error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

// Reset password endpoint
router.post('/reset-password', (req,res)=>resetAccount(req,res));
export async function resetAccount(req:Request,res:Response, portalUrl?:string) {
  try {
    const { token, password, confirmPassword } = req.body as {
      token?: string;
      password?: string;
      confirmPassword?: string;
    };

    if (typeof token!=='string'||!token) {
      return res.status(400).json({ success: false, message: 'Token is required' });
    }

    if (!password || !confirmPassword) {
      return res.status(400).json({ success: false, message: 'Password and confirmation are required' });
    }

    if (password !== confirmPassword) {
      return res.status(400).json({ success: false, message: 'Passwords do not match' });
    }

    // Validate password strength
    if (password.length < 8) {
      return res.status(400).json({ success: false, message: 'Password must be at least 8 characters long' });
    }

    if (!/[a-z]/.test(password)) {
      return res.status(400).json({ success: false, message: 'Password must contain at least one lowercase letter' });
    }

    if (!/[A-Z]/.test(password)) {
      return res.status(400).json({ success: false, message: 'Password must contain at least one uppercase letter' });
    }

    if (!/[0-9]/.test(password)) {
      return res.status(400).json({ success: false, message: 'Password must contain at least one number' });
    }

    if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(password)) {
      return res.status(400).json({ success: false, message: 'Password must contain at least one special character' });
    }

    // Find valid token
    const passwordToken = await prisma.passwordToken.findFirst({
      where: {
        token,
        purpose: 'PASSWORD_RESET',
        used: false,
        expiresAt: { gte: new Date() },
      },
      include: {
        user: true,
      },
    });

    if (!passwordToken) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired reset token',
      });
    }

    // Hash new password
    const hashedPassword = await bcrypt.hash(password, 10);

    const saved=await prisma.$transaction(async tx=>{
      const consumed=await tx.passwordToken.updateMany({where:{id:passwordToken.id,used:false,expiresAt:{gt:new Date()}},data:{used:true,usedAt:new Date()}});
      if(!consumed.count)return false;
      await tx.user.update({where:{id:passwordToken.userId},data:{password:hashedPassword}});
      await tx.portalSession.deleteMany({where:{grant:{contact:{linkedUserId:passwordToken.userId}}}});
      return true;
    });
    if(!saved)return res.status(400).json({message:'This link is no longer available.'});

    console.log(`[AUTH] Password reset completed for user: ${passwordToken.user.email}`);

    if(portalUrl || passwordToken.user.globalRole==='CUSTOMER')return res.json({success:true,customer:true});
    const jwtToken = signSessionToken(
      {
        userId: passwordToken.user.id,
        email: passwordToken.user.email,
        globalRole: passwordToken.user.globalRole,
      },
      '48h',
    );

    res.json({
      success: true,
      message: 'Password reset successful',
      token: jwtToken,
      user: {
        id: passwordToken.user.id,
        email: passwordToken.user.email,
        fullName: passwordToken.user.fullName,
        globalRole: passwordToken.user.globalRole,
        emailVerified: passwordToken.user.emailVerified,
      },
    });
  } catch (error) {
    console.error('Reset password error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

export default router;
