import prisma from '../../persistence/prisma.js';

/** Stable catalog keys (NG-088 / requirements §7). Idempotent upsert by `code`. */
const PERMISSIONS: { code: string; label: string; category: string }[] = [
  // Activity (§7.1)
  { code: 'VIEW_ACTIVITIES', label: 'View activities', category: 'activity' },
  { code: 'CREATE_ACTIVITIES', label: 'Create activities', category: 'activity' },
  { code: 'EDIT_ACTIVITIES', label: 'Edit activities', category: 'activity' },
  { code: 'ARCHIVE_ACTIVITIES', label: 'Archive activities', category: 'activity' },
  { code: 'TRANSITION_ACTIVITIES', label: 'Transition activities', category: 'activity' },
  { code: 'ASSIGN_ACTIVITIES', label: 'Assign activities', category: 'activity' },
  { code: 'ASSIGNABLE_USER', label: 'Assignable user', category: 'activity' },
  { code: 'COMMENT', label: 'Comment', category: 'activity' },
  { code: 'ADD_ATTACHMENTS', label: 'Add attachments', category: 'activity' },
  // Workspace (§7.2)
  { code: 'MANAGE_MEMBERS', label: 'Manage members', category: 'workspace' },
  { code: 'MANAGE_BOARDS', label: 'Manage boards', category: 'workspace' },
  { code: 'CONFIGURE_WORKSPACE', label: 'Configure workspace', category: 'workspace' },
  { code: 'VIEW_ARCHIVE', label: 'View Archive', category: 'workspace' },
  { code: 'RESTORE_ARCHIVED_ITEMS', label: 'Restore archived items', category: 'workspace' },
  { code: 'DELETE_ARCHIVED_ITEMS', label: 'Delete archived items permanently', category: 'workspace' },
  // Wiki (NGF-043 / NG-511)
  { code: 'VIEW_WIKI', label: 'View wiki', category: 'wiki' },
  { code: 'EDIT_WIKI', label: 'Edit wiki pages', category: 'wiki' },
  { code: 'COMMENT_WIKI', label: 'Comment', category: 'wiki' },
  { code: 'ARCHIVE_WIKI_PAGES', label: 'Archive wiki pages', category: 'wiki' },
  { code: 'MANAGE_WIKI', label: 'Manage wiki tree', category: 'wiki' },
  // Whiteboards (NGF-052 / NG-714)
  { code: 'VIEW_WHITEBOARD', label: 'View whiteboards', category: 'whiteboard' },
  { code: 'EDIT_WHITEBOARD', label: 'Edit whiteboards', category: 'whiteboard' },
  { code: 'ARCHIVE_WHITEBOARDS', label: 'Archive whiteboards', category: 'whiteboard' },
  { code: 'MANAGE_WHITEBOARD', label: 'Manage whiteboards', category: 'whiteboard' },
  // Catalogue (NG-759 / NGF-045) — global manage is Admin/System Admin; attach uses workspace Owner/Manager
  { code: 'CATALOGUE_VIEW', label: 'View products & services catalogue', category: 'catalogue' },
  { code: 'CATALOGUE_MANAGE', label: 'Manage products, services & components', category: 'catalogue' },
  { code: 'CATALOGUE_ATTACH_WORKSPACE', label: 'Attach catalogue products/services to workspace', category: 'catalogue' },
];

export async function seedPermissionsCatalog(): Promise<void> {
  for (const p of PERMISSIONS) {
    await prisma.permission.upsert({
      where: { code: p.code },
      create: {
        code: p.code,
        label: p.label,
        category: p.category,
      },
      update: {
        label: p.label,
        category: p.category,
      },
    });
  }
}
