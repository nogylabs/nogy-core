import { issueActivation } from '../core/account-links.js';
import { Router } from 'express';
import bcrypt from 'bcrypt';
import prisma from '../../../platform/persistence/prisma.js';
import { findUserByEmail } from '../user-email-lookup.js';
import { authenticateToken, requireSystemAdmin } from '../../../platform/auth/auth-middleware.js';

const router = Router();

// Get all users (System Admin only)
router.get('/', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const users = await prisma.user.findMany({
      select: {
        id: true,
        email: true,
        emailVerified: true,
        globalRole: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    
    res.json(users);
  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Create new user
router.post('/', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { email, fullName, password, globalRole, sendEmail } = req.body as {
      email?: string;
      fullName?: string;
      password?: string;
      globalRole?: string;
      sendEmail?: boolean;
    };

    if (!email) {
      return res.status(400).json({ success: false, message: 'Email is required' });
    }

    // Check if user already exists
    const existing = await findUserByEmail(email);

    if (existing) {
      return res.status(409).json({ success: false, message: 'User with this email already exists' });
    }

    // Hash password if provided
    let hashedPassword: string | null = null;
    if (password) {
      hashedPassword = await bcrypt.hash(password, 10);
    }

    // Get default INTERNAL directory
    const localDir = await prisma.directory.findFirst({
      where: { type: 'INTERNAL', isDefault: true },
    });

    if (!localDir) {
      return res.status(500).json({ success: false, message: 'Default directory not found' });
    }

    // Get system default timezone
    const timezoneSettings = await prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: { defaultTimezone: true },
    });
    const defaultTimezone = timezoneSettings?.defaultTimezone || 'UTC';

    // Create user
    const user = await prisma.user.create({
      data: {
        email,
        fullName: fullName || null,
        timezone: defaultTimezone,
        password: hashedPassword,
        emailVerified: password ? true : false,
        globalRole: (globalRole === 'CUSTOMER' ? 'CUSTOMER' : globalRole === 'SYSTEM_ADMIN' ? 'SYSTEM_ADMIN' : 'USER') as any,
        origin: 'ADMIN_CREATED',
        lifecycleStatus: 'ACTIVE',
      },
    });

    // Create directory account
    await prisma.userDirectoryAccount.create({
      data: {
        userId: user.id,
        directoryId: localDir.id,
        username: email,
        isActive: true,
      },
    });

    const responseMessage = !password || sendEmail
      ? await issueActivation(user.id, email, Boolean(sendEmail))
      : 'User created successfully';

    res.status(201).json({
      success: true,
      message: responseMessage,
      user: {
        id: user.id,
        email: user.email,
        globalRole: user.globalRole,
      },
    });
  } catch (error) {
    console.error('Create user error');
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Update user
router.patch('/:id', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { email, globalRole, emailVerified } = req.body as {
      email?: string;
      globalRole?: string;
      emailVerified?: boolean;
    };

    const updateData: any = {};
    
    if (email) updateData.email = email;
    if (globalRole) updateData.globalRole = (globalRole === 'CUSTOMER' ? 'CUSTOMER' : globalRole === 'SYSTEM_ADMIN' ? 'SYSTEM_ADMIN' : 'USER') as any;
    if (emailVerified !== undefined) updateData.emailVerified = emailVerified;

    const user = await prisma.user.update({
      where: { id },
      data: updateData,
      select: {
        id: true,
        email: true,
        globalRole: true,
        emailVerified: true,
      },
    });

    res.json({
      success: true,
      message: 'User updated successfully',
      user,
    });
  } catch (error) {
    console.error('Update user error');
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Delete user
router.delete('/:id', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    await prisma.user.delete({
      where: { id },
    });

    res.json({
      success: true,
      message: 'User deleted successfully',
    });
  } catch (error) {
    console.error('Delete user error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

export default router;

