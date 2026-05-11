-- CreateEnum
CREATE TYPE "GlobalRole" AS ENUM ('USER', 'ADMIN', 'SYSTEM_ADMIN');

-- CreateEnum
CREATE TYPE "WorkspaceType" AS ENUM ('PORTFOLIO', 'PROGRAM', 'DEVELOPMENT', 'SERVICE_DESK', 'CUSTOM');

-- CreateEnum
CREATE TYPE "WorkspaceRole" AS ENUM ('MANAGER', 'MEMBER', 'GUEST');

-- CreateEnum
CREATE TYPE "WorkspaceVisibility" AS ENUM ('OPEN', 'PRIVATE');

-- CreateEnum
CREATE TYPE "WorkspaceLifecycleStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "DirectoryType" AS ENUM ('INTERNAL', 'LDAP');

-- CreateEnum
CREATE TYPE "TokenPurpose" AS ENUM ('ACCOUNT_ACTIVATION', 'PASSWORD_RESET');

-- CreateEnum
CREATE TYPE "AccessRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'DENIED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ActivityStatusCategory" AS ENUM ('TODO', 'IN_PROGRESS', 'BLOCKED', 'WAITING', 'DONE');

-- CreateEnum
CREATE TYPE "FlowPort" AS ENUM ('TOP_LEFT', 'TOP_CENTER', 'TOP_RIGHT', 'RIGHT_TOP', 'RIGHT_CENTER', 'RIGHT_BOTTOM', 'BOTTOM_RIGHT', 'BOTTOM_CENTER', 'BOTTOM_LEFT', 'LEFT_BOTTOM', 'LEFT_CENTER', 'LEFT_TOP');

-- CreateEnum
CREATE TYPE "FlowEdgeStyle" AS ENUM ('DASHED', 'SOLID');

-- CreateEnum
CREATE TYPE "FieldType" AS ENUM ('TEXT', 'TEXTAREA', 'MARKDOWN', 'NUMBER', 'TOGGLE', 'DATE', 'DATETIME', 'SINGLE_SELECT', 'MULTI_SELECT', 'USER_SINGLE', 'USER_MULTI', 'URL');

-- CreateEnum
CREATE TYPE "FieldUiHint" AS ENUM ('INPUT', 'TEXTAREA', 'MARKDOWN', 'DROPDOWN', 'RADIO', 'CHECKBOXES', 'TAGS', 'COLOR_TAGS');

-- CreateEnum
CREATE TYPE "ActivityEventType" AS ENUM ('CREATED', 'STATUS_CHANGED', 'ASSIGNEE_CHANGED', 'FIELD_CHANGED', 'COMPLETED_SET', 'COMPLETED_CLEARED');

-- CreateEnum
CREATE TYPE "StoredFileOwnerType" AS ENUM ('ACTIVITY', 'USER', 'WORKSPACE');

-- CreateEnum
CREATE TYPE "StoredFileKind" AS ENUM ('ATTACHMENT', 'AVATAR', 'LOGO');

-- CreateEnum
CREATE TYPE "ScreenType" AS ENUM ('STANDARD', 'TRANSITION');

-- CreateEnum
CREATE TYPE "SavedFilterVisibility" AS ENUM ('PRIVATE', 'SHARED', 'ALL_USERS');

-- CreateEnum
CREATE TYPE "FavoriteTargetType" AS ENUM ('WORKSPACE', 'SAVED_FILTER', 'BOARD', 'DASHBOARD');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password" TEXT,
    "fullName" TEXT,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "emailVerified" BOOLEAN NOT NULL DEFAULT false,
    "globalRole" "GlobalRole" NOT NULL DEFAULT 'USER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserPreference" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "preferences" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserPreference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SavedFilter" (
    "id" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT,
    "description" TEXT,
    "visibility" "SavedFilterVisibility" NOT NULL DEFAULT 'PRIVATE',
    "queryJson" JSONB NOT NULL,
    "canonicalUrl" TEXT NOT NULL,
    "columnsJson" JSONB,
    "selectedFields" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SavedFilter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SavedFilterShare" (
    "id" TEXT NOT NULL,
    "savedFilterId" TEXT NOT NULL,
    "sharedWithUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SavedFilterShare_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Favorite" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "targetType" "FavoriteTargetType" NOT NULL,
    "targetId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Favorite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InstanceSettings" (
    "id" TEXT NOT NULL DEFAULT 'INSTANCE',
    "auditRetentionDays" INTEGER,
    "passwordTokenTTLHours" INTEGER NOT NULL DEFAULT 48,
    "defaultTimezone" TEXT NOT NULL DEFAULT 'UTC',
    "smtpEnabled" BOOLEAN NOT NULL DEFAULT false,
    "smtpHost" TEXT,
    "smtpPort" INTEGER,
    "smtpUsername" TEXT,
    "smtpPassword" TEXT,
    "smtpSecure" BOOLEAN,
    "fromEmail" TEXT,
    "fromName" TEXT,
    "replyToEmail" TEXT,
    "smtpUpdatedAt" TIMESTAMP(3),
    "smtpUpdatedByUserId" TEXT,
    "logoData" TEXT,
    "logoMimeType" TEXT,
    "logoFileName" TEXT,
    "selfRegistrationEnabled" BOOLEAN NOT NULL DEFAULT false,
    "accessRequestExpirationDays" INTEGER NOT NULL DEFAULT 30,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InstanceSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Directory" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "DirectoryType" NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "config" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Directory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserDirectoryAccount" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "directoryId" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "externalId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserDirectoryAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Workspace" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "type" "WorkspaceType" NOT NULL,
    "parentId" TEXT,
    "rootId" TEXT,
    "path" TEXT NOT NULL DEFAULT '/',
    "description" TEXT,
    "activityTypeSchemeId" TEXT,
    "activityFlowSchemaId" TEXT,
    "screenSchemeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "visibility" "WorkspaceVisibility" NOT NULL DEFAULT 'OPEN',
    "lifecycleStatus" "WorkspaceLifecycleStatus" NOT NULL DEFAULT 'ACTIVE',

    CONSTRAINT "Workspace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Permission" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Permission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceRolePermission" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "role" "WorkspaceRole" NOT NULL,
    "permissionId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceRolePermission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceMembership" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "WorkspaceRole" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,

    CONSTRAINT "WorkspaceMembership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspacePreference" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "preferenceType" TEXT NOT NULL,
    "preferenceValue" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspacePreference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Board" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "configuration" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "ownerUserId" TEXT,

    CONSTRAINT "Board_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BoardColumn" (
    "id" TEXT NOT NULL,
    "boardId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT,
    "orderIndex" INTEGER NOT NULL,
    "wipLimit" INTEGER,
    "maxLimit" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BoardColumn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BoardColumnStatusMapping" (
    "id" TEXT NOT NULL,
    "boardColumnId" TEXT NOT NULL,
    "boardId" TEXT NOT NULL,
    "statusId" TEXT NOT NULL,
    "orderIndex" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "BoardColumnStatusMapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PasswordToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "purpose" "TokenPurpose" NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "used" BOOLEAN NOT NULL DEFAULT false,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PasswordToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccessRequest" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "fullName" TEXT,
    "reason" TEXT NOT NULL,
    "status" "AccessRequestStatus" NOT NULL DEFAULT 'PENDING',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "reviewedAt" TIMESTAMP(3),
    "reviewedBy" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccessRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT,
    "data" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityType" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "icon" TEXT,
    "color" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityTypeScheme" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "maxLevels" INTEGER NOT NULL DEFAULT 4,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityTypeScheme_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityTypeSchemeLevel" (
    "id" TEXT NOT NULL,
    "schemeId" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityTypeSchemeLevel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityTypeSchemeAssignment" (
    "id" TEXT NOT NULL,
    "schemeLevelId" TEXT NOT NULL,
    "typeId" TEXT NOT NULL,
    "orderIndex" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityTypeSchemeAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityStatus" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" "ActivityStatusCategory" NOT NULL,
    "color" TEXT,
    "defaultDescription" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityStatus_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityFlow" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "latestPublishedVersionNumber" INTEGER NOT NULL DEFAULT 0,
    "latestPublishedVersionId" TEXT,
    "currentDraftVersionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityFlow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityFlowVersion" (
    "id" TEXT NOT NULL,
    "flowId" TEXT NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "definitionJson" JSONB,
    "publishedByUserId" TEXT,
    "lastEditedByUserId" TEXT,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityFlowVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityFlowNodeVersion" (
    "id" TEXT NOT NULL,
    "flowVersionId" TEXT NOT NULL,
    "statusId" TEXT,
    "isInitial" BOOLEAN NOT NULL DEFAULT false,
    "label" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "posX" INTEGER NOT NULL DEFAULT 0,
    "posY" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityFlowNodeVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityFlowTransitionVersion" (
    "id" TEXT NOT NULL,
    "flowVersionId" TEXT NOT NULL,
    "fromNodeId" TEXT NOT NULL,
    "toNodeId" TEXT NOT NULL,
    "fromPort" "FlowPort" NOT NULL DEFAULT 'RIGHT_CENTER',
    "toPort" "FlowPort" NOT NULL DEFAULT 'LEFT_CENTER',
    "label" TEXT NOT NULL DEFAULT '',
    "style" "FlowEdgeStyle" NOT NULL DEFAULT 'DASHED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityFlowTransitionVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityFlowNode" (
    "id" TEXT NOT NULL,
    "flowId" TEXT NOT NULL,
    "statusId" TEXT,
    "isInitial" BOOLEAN NOT NULL DEFAULT false,
    "label" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "posX" INTEGER NOT NULL DEFAULT 0,
    "posY" INTEGER NOT NULL DEFAULT 0,
    "width" INTEGER,
    "height" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityFlowNode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityFlowTransition" (
    "id" TEXT NOT NULL,
    "flowId" TEXT NOT NULL,
    "fromNodeId" TEXT NOT NULL,
    "fromPort" "FlowPort" NOT NULL,
    "toNodeId" TEXT NOT NULL,
    "toPort" "FlowPort" NOT NULL,
    "label" TEXT,
    "style" "FlowEdgeStyle" NOT NULL DEFAULT 'DASHED',
    "rules" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityFlowTransition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityFlowSchema" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "activityTypeSchemeId" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityFlowSchema_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityFlowAssignment" (
    "id" TEXT NOT NULL,
    "flowSchemaId" TEXT NOT NULL,
    "activityTypeId" TEXT NOT NULL,
    "flowId" TEXT NOT NULL,
    "pinnedVersionNumber" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityFlowAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Activity" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "activityTypeId" TEXT NOT NULL,
    "currentStatusId" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "description" TEXT,
    "creatorId" TEXT,
    "reporterId" TEXT NOT NULL,
    "assigneeId" TEXT,
    "parentId" TEXT,
    "rank" TEXT,
    "startDate" TIMESTAMP(3),
    "dueDate" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "tags" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Activity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityEvent" (
    "id" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "entityType" TEXT NOT NULL DEFAULT 'activity',
    "type" "ActivityEventType" NOT NULL,
    "actorId" TEXT,
    "fieldKey" TEXT,
    "fromValue" JSONB,
    "toValue" JSONB,
    "meta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivityEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FieldDefinition" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "FieldType" NOT NULL,
    "uiHint" "FieldUiHint" NOT NULL,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "isEditable" BOOLEAN NOT NULL DEFAULT true,
    "settings" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FieldDefinition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FieldOption" (
    "id" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "orderIndex" INTEGER NOT NULL DEFAULT 0,
    "color" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FieldOption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FieldScheme" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FieldScheme_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FieldSchemeField" (
    "id" TEXT NOT NULL,
    "fieldSchemeId" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "hidden" BOOLEAN NOT NULL DEFAULT false,
    "orderIndex" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FieldSchemeField_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Screen" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "screenType" "ScreenType" NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Screen_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScreenField" (
    "id" TEXT NOT NULL,
    "screenId" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "orderIndex" INTEGER NOT NULL DEFAULT 0,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "isLocked" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScreenField_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScreenFieldLayoutSettings" (
    "id" TEXT NOT NULL,
    "screenFieldId" TEXT NOT NULL,
    "creationDefaultValue" TEXT,
    "creationRequiredTo" TEXT DEFAULT 'None',
    "creationHideTo" TEXT DEFAULT 'None',
    "viewHideTo" TEXT DEFAULT 'None',
    "viewEditableBy" TEXT DEFAULT 'All',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScreenFieldLayoutSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScreenScheme" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "activityTypeSchemeId" TEXT NOT NULL,
    "fieldSchemeId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScreenScheme_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScreenAssignment" (
    "id" TEXT NOT NULL,
    "screenSchemeId" TEXT NOT NULL,
    "activityTypeId" TEXT NOT NULL,
    "screenId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScreenAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityFieldValue" (
    "id" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "stringValue" TEXT,
    "textValue" TEXT,
    "numberValue" DOUBLE PRECISION,
    "boolValue" BOOLEAN,
    "dateValue" TIMESTAMP(3),
    "dateTimeValue" TIMESTAMP(3),
    "urlValue" TEXT,
    "optionId" TEXT,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityFieldValue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityFieldOptionValue" (
    "id" TEXT NOT NULL,
    "valueId" TEXT NOT NULL,
    "optionId" TEXT NOT NULL,
    "orderIndex" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ActivityFieldOptionValue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityFieldUserValue" (
    "id" TEXT NOT NULL,
    "valueId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "ActivityFieldUserValue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityComment" (
    "id" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ActivityComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoredFile" (
    "id" TEXT NOT NULL,
    "originalFileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "checksumSha256" TEXT,
    "uploadedByUserId" TEXT NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoredFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoredFileLink" (
    "id" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "ownerType" "StoredFileOwnerType" NOT NULL,
    "ownerId" TEXT NOT NULL,
    "kind" "StoredFileKind" NOT NULL,
    "position" INTEGER,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoredFileLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "UserPreference_userId_key" ON "UserPreference"("userId");

-- CreateIndex
CREATE INDEX "UserPreference_userId_idx" ON "UserPreference"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "SavedFilter_slug_key" ON "SavedFilter"("slug");

-- CreateIndex
CREATE INDEX "SavedFilter_ownerUserId_updatedAt_idx" ON "SavedFilter"("ownerUserId", "updatedAt");

-- CreateIndex
CREATE INDEX "SavedFilter_visibility_updatedAt_idx" ON "SavedFilter"("visibility", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SavedFilter_ownerUserId_name_key" ON "SavedFilter"("ownerUserId", "name");

-- CreateIndex
CREATE INDEX "SavedFilterShare_sharedWithUserId_idx" ON "SavedFilterShare"("sharedWithUserId");

-- CreateIndex
CREATE INDEX "SavedFilterShare_savedFilterId_idx" ON "SavedFilterShare"("savedFilterId");

-- CreateIndex
CREATE UNIQUE INDEX "SavedFilterShare_savedFilterId_sharedWithUserId_key" ON "SavedFilterShare"("savedFilterId", "sharedWithUserId");

-- CreateIndex
CREATE INDEX "Favorite_userId_createdAt_idx" ON "Favorite"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "Favorite_targetType_targetId_idx" ON "Favorite"("targetType", "targetId");

-- CreateIndex
CREATE UNIQUE INDEX "Favorite_userId_targetType_targetId_key" ON "Favorite"("userId", "targetType", "targetId");

-- CreateIndex
CREATE UNIQUE INDEX "Directory_name_key" ON "Directory"("name");

-- CreateIndex
CREATE INDEX "Directory_type_isActive_idx" ON "Directory"("type", "isActive");

-- CreateIndex
CREATE INDEX "UserDirectoryAccount_userId_directoryId_idx" ON "UserDirectoryAccount"("userId", "directoryId");

-- CreateIndex
CREATE UNIQUE INDEX "UserDirectoryAccount_directoryId_username_key" ON "UserDirectoryAccount"("directoryId", "username");

-- CreateIndex
CREATE UNIQUE INDEX "Workspace_slug_key" ON "Workspace"("slug");

-- CreateIndex
CREATE INDEX "Workspace_parentId_idx" ON "Workspace"("parentId");

-- CreateIndex
CREATE INDEX "Workspace_rootId_idx" ON "Workspace"("rootId");

-- CreateIndex
CREATE INDEX "Workspace_type_idx" ON "Workspace"("type");

-- CreateIndex
CREATE INDEX "Workspace_path_idx" ON "Workspace"("path");

-- CreateIndex
CREATE INDEX "Workspace_activityTypeSchemeId_idx" ON "Workspace"("activityTypeSchemeId");

-- CreateIndex
CREATE INDEX "Workspace_activityFlowSchemaId_idx" ON "Workspace"("activityFlowSchemaId");

-- CreateIndex
CREATE INDEX "Workspace_screenSchemeId_idx" ON "Workspace"("screenSchemeId");

-- CreateIndex
CREATE INDEX "Workspace_ownerUserId_idx" ON "Workspace"("ownerUserId");

-- CreateIndex
CREATE UNIQUE INDEX "Permission_code_key" ON "Permission"("code");

-- CreateIndex
CREATE INDEX "Permission_category_idx" ON "Permission"("category");

-- CreateIndex
CREATE INDEX "WorkspaceRolePermission_workspaceId_idx" ON "WorkspaceRolePermission"("workspaceId");

-- CreateIndex
CREATE INDEX "WorkspaceRolePermission_permissionId_idx" ON "WorkspaceRolePermission"("permissionId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceRolePermission_workspaceId_role_permissionId_key" ON "WorkspaceRolePermission"("workspaceId", "role", "permissionId");

-- CreateIndex
CREATE INDEX "WorkspaceMembership_userId_role_idx" ON "WorkspaceMembership"("userId", "role");

-- CreateIndex
CREATE INDEX "WorkspaceMembership_workspaceId_role_idx" ON "WorkspaceMembership"("workspaceId", "role");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceMembership_workspaceId_userId_key" ON "WorkspaceMembership"("workspaceId", "userId");

-- CreateIndex
CREATE INDEX "WorkspacePreference_workspaceId_idx" ON "WorkspacePreference"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspacePreference_workspaceId_preferenceType_key" ON "WorkspacePreference"("workspaceId", "preferenceType");

-- CreateIndex
CREATE INDEX "Board_workspaceId_idx" ON "Board"("workspaceId");

-- CreateIndex
CREATE INDEX "Board_workspaceId_type_idx" ON "Board"("workspaceId", "type");

-- CreateIndex
CREATE INDEX "Board_workspaceId_archived_idx" ON "Board"("workspaceId", "archived");

-- CreateIndex
CREATE INDEX "Board_ownerUserId_idx" ON "Board"("ownerUserId");

-- CreateIndex
CREATE INDEX "BoardColumn_boardId_idx" ON "BoardColumn"("boardId");

-- CreateIndex
CREATE INDEX "BoardColumn_boardId_orderIndex_idx" ON "BoardColumn"("boardId", "orderIndex");

-- CreateIndex
CREATE INDEX "BoardColumnStatusMapping_boardColumnId_idx" ON "BoardColumnStatusMapping"("boardColumnId");

-- CreateIndex
CREATE INDEX "BoardColumnStatusMapping_boardId_idx" ON "BoardColumnStatusMapping"("boardId");

-- CreateIndex
CREATE UNIQUE INDEX "BoardColumnStatusMapping_boardId_statusId_key" ON "BoardColumnStatusMapping"("boardId", "statusId");

-- CreateIndex
CREATE UNIQUE INDEX "BoardColumnStatusMapping_boardColumnId_statusId_key" ON "BoardColumnStatusMapping"("boardColumnId", "statusId");

-- CreateIndex
CREATE UNIQUE INDEX "PasswordToken_token_key" ON "PasswordToken"("token");

-- CreateIndex
CREATE INDEX "PasswordToken_userId_purpose_expiresAt_used_idx" ON "PasswordToken"("userId", "purpose", "expiresAt", "used");

-- CreateIndex
CREATE UNIQUE INDEX "AccessRequest_email_key" ON "AccessRequest"("email");

-- CreateIndex
CREATE INDEX "AccessRequest_status_requestedAt_idx" ON "AccessRequest"("status", "requestedAt");

-- CreateIndex
CREATE INDEX "AccessRequest_email_idx" ON "AccessRequest"("email");

-- CreateIndex
CREATE INDEX "AuditLog_actorId_idx" ON "AuditLog"("actorId");

-- CreateIndex
CREATE INDEX "AuditLog_targetType_targetId_idx" ON "AuditLog"("targetType", "targetId");

-- CreateIndex
CREATE UNIQUE INDEX "ActivityType_key_key" ON "ActivityType"("key");

-- CreateIndex
CREATE INDEX "ActivityType_key_idx" ON "ActivityType"("key");

-- CreateIndex
CREATE UNIQUE INDEX "ActivityTypeScheme_name_key" ON "ActivityTypeScheme"("name");

-- CreateIndex
CREATE INDEX "ActivityTypeScheme_name_idx" ON "ActivityTypeScheme"("name");

-- CreateIndex
CREATE INDEX "ActivityTypeSchemeLevel_schemeId_level_idx" ON "ActivityTypeSchemeLevel"("schemeId", "level");

-- CreateIndex
CREATE UNIQUE INDEX "ActivityTypeSchemeLevel_schemeId_level_key" ON "ActivityTypeSchemeLevel"("schemeId", "level");

-- CreateIndex
CREATE INDEX "ActivityTypeSchemeAssignment_schemeLevelId_orderIndex_idx" ON "ActivityTypeSchemeAssignment"("schemeLevelId", "orderIndex");

-- CreateIndex
CREATE UNIQUE INDEX "ActivityTypeSchemeAssignment_schemeLevelId_typeId_key" ON "ActivityTypeSchemeAssignment"("schemeLevelId", "typeId");

-- CreateIndex
CREATE UNIQUE INDEX "ActivityStatus_key_key" ON "ActivityStatus"("key");

-- CreateIndex
CREATE INDEX "ActivityStatus_key_idx" ON "ActivityStatus"("key");

-- CreateIndex
CREATE INDEX "ActivityStatus_category_idx" ON "ActivityStatus"("category");

-- CreateIndex
CREATE INDEX "ActivityFlow_name_idx" ON "ActivityFlow"("name");

-- CreateIndex
CREATE INDEX "ActivityFlowVersion_flowId_status_idx" ON "ActivityFlowVersion"("flowId", "status");

-- CreateIndex
CREATE INDEX "ActivityFlowVersion_versionNumber_idx" ON "ActivityFlowVersion"("versionNumber");

-- CreateIndex
CREATE UNIQUE INDEX "ActivityFlowVersion_flowId_versionNumber_key" ON "ActivityFlowVersion"("flowId", "versionNumber");

-- CreateIndex
CREATE INDEX "ActivityFlowNodeVersion_flowVersionId_idx" ON "ActivityFlowNodeVersion"("flowVersionId");

-- CreateIndex
CREATE INDEX "ActivityFlowNodeVersion_statusId_idx" ON "ActivityFlowNodeVersion"("statusId");

-- CreateIndex
CREATE INDEX "ActivityFlowTransitionVersion_flowVersionId_idx" ON "ActivityFlowTransitionVersion"("flowVersionId");

-- CreateIndex
CREATE INDEX "ActivityFlowTransitionVersion_fromNodeId_idx" ON "ActivityFlowTransitionVersion"("fromNodeId");

-- CreateIndex
CREATE INDEX "ActivityFlowTransitionVersion_toNodeId_idx" ON "ActivityFlowTransitionVersion"("toNodeId");

-- CreateIndex
CREATE UNIQUE INDEX "ActivityFlowTransitionVersion_flowVersionId_fromNodeId_from_key" ON "ActivityFlowTransitionVersion"("flowVersionId", "fromNodeId", "fromPort", "toNodeId", "toPort");

-- CreateIndex
CREATE INDEX "ActivityFlowNode_flowId_idx" ON "ActivityFlowNode"("flowId");

-- CreateIndex
CREATE INDEX "ActivityFlowNode_statusId_idx" ON "ActivityFlowNode"("statusId");

-- CreateIndex
CREATE INDEX "ActivityFlowTransition_flowId_fromNodeId_idx" ON "ActivityFlowTransition"("flowId", "fromNodeId");

-- CreateIndex
CREATE INDEX "ActivityFlowTransition_flowId_toNodeId_idx" ON "ActivityFlowTransition"("flowId", "toNodeId");

-- CreateIndex
CREATE UNIQUE INDEX "ActivityFlowTransition_flowId_fromNodeId_fromPort_toNodeId__key" ON "ActivityFlowTransition"("flowId", "fromNodeId", "fromPort", "toNodeId", "toPort");

-- CreateIndex
CREATE UNIQUE INDEX "ActivityFlowSchema_name_key" ON "ActivityFlowSchema"("name");

-- CreateIndex
CREATE INDEX "ActivityFlowSchema_name_idx" ON "ActivityFlowSchema"("name");

-- CreateIndex
CREATE INDEX "ActivityFlowAssignment_flowId_idx" ON "ActivityFlowAssignment"("flowId");

-- CreateIndex
CREATE UNIQUE INDEX "ActivityFlowAssignment_flowSchemaId_activityTypeId_key" ON "ActivityFlowAssignment"("flowSchemaId", "activityTypeId");

-- CreateIndex
CREATE UNIQUE INDEX "Activity_key_key" ON "Activity"("key");

-- CreateIndex
CREATE INDEX "Activity_workspaceId_activityTypeId_idx" ON "Activity"("workspaceId", "activityTypeId");

-- CreateIndex
CREATE INDEX "Activity_currentStatusId_idx" ON "Activity"("currentStatusId");

-- CreateIndex
CREATE INDEX "Activity_assigneeId_idx" ON "Activity"("assigneeId");

-- CreateIndex
CREATE INDEX "Activity_reporterId_idx" ON "Activity"("reporterId");

-- CreateIndex
CREATE INDEX "Activity_creatorId_idx" ON "Activity"("creatorId");

-- CreateIndex
CREATE INDEX "Activity_workspaceId_dueDate_idx" ON "Activity"("workspaceId", "dueDate");

-- CreateIndex
CREATE INDEX "Activity_workspaceId_completedAt_idx" ON "Activity"("workspaceId", "completedAt");

-- CreateIndex
CREATE INDEX "Activity_workspaceId_rank_idx" ON "Activity"("workspaceId", "rank");

-- CreateIndex
CREATE INDEX "ActivityEvent_activityId_createdAt_idx" ON "ActivityEvent"("activityId", "createdAt");

-- CreateIndex
CREATE INDEX "ActivityEvent_type_createdAt_idx" ON "ActivityEvent"("type", "createdAt");

-- CreateIndex
CREATE INDEX "ActivityEvent_actorId_idx" ON "ActivityEvent"("actorId");

-- CreateIndex
CREATE INDEX "ActivityEvent_fieldKey_idx" ON "ActivityEvent"("fieldKey");

-- CreateIndex
CREATE UNIQUE INDEX "FieldDefinition_key_key" ON "FieldDefinition"("key");

-- CreateIndex
CREATE INDEX "FieldOption_fieldId_orderIndex_idx" ON "FieldOption"("fieldId", "orderIndex");

-- CreateIndex
CREATE UNIQUE INDEX "FieldOption_fieldId_key_key" ON "FieldOption"("fieldId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "FieldScheme_name_key" ON "FieldScheme"("name");

-- CreateIndex
CREATE INDEX "FieldSchemeField_fieldSchemeId_orderIndex_idx" ON "FieldSchemeField"("fieldSchemeId", "orderIndex");

-- CreateIndex
CREATE UNIQUE INDEX "FieldSchemeField_fieldSchemeId_fieldId_key" ON "FieldSchemeField"("fieldSchemeId", "fieldId");

-- CreateIndex
CREATE UNIQUE INDEX "Screen_name_key" ON "Screen"("name");

-- CreateIndex
CREATE INDEX "Screen_name_idx" ON "Screen"("name");

-- CreateIndex
CREATE INDEX "Screen_screenType_idx" ON "Screen"("screenType");

-- CreateIndex
CREATE INDEX "ScreenField_screenId_orderIndex_idx" ON "ScreenField"("screenId", "orderIndex");

-- CreateIndex
CREATE UNIQUE INDEX "ScreenField_screenId_fieldId_key" ON "ScreenField"("screenId", "fieldId");

-- CreateIndex
CREATE UNIQUE INDEX "ScreenFieldLayoutSettings_screenFieldId_key" ON "ScreenFieldLayoutSettings"("screenFieldId");

-- CreateIndex
CREATE UNIQUE INDEX "ScreenScheme_name_key" ON "ScreenScheme"("name");

-- CreateIndex
CREATE INDEX "ScreenScheme_name_idx" ON "ScreenScheme"("name");

-- CreateIndex
CREATE INDEX "ScreenAssignment_screenId_idx" ON "ScreenAssignment"("screenId");

-- CreateIndex
CREATE UNIQUE INDEX "ScreenAssignment_screenSchemeId_activityTypeId_key" ON "ScreenAssignment"("screenSchemeId", "activityTypeId");

-- CreateIndex
CREATE INDEX "ActivityFieldValue_fieldId_idx" ON "ActivityFieldValue"("fieldId");

-- CreateIndex
CREATE UNIQUE INDEX "ActivityFieldValue_activityId_fieldId_key" ON "ActivityFieldValue"("activityId", "fieldId");

-- CreateIndex
CREATE INDEX "ActivityFieldOptionValue_valueId_orderIndex_idx" ON "ActivityFieldOptionValue"("valueId", "orderIndex");

-- CreateIndex
CREATE UNIQUE INDEX "ActivityFieldOptionValue_valueId_optionId_key" ON "ActivityFieldOptionValue"("valueId", "optionId");

-- CreateIndex
CREATE INDEX "ActivityFieldUserValue_valueId_idx" ON "ActivityFieldUserValue"("valueId");

-- CreateIndex
CREATE UNIQUE INDEX "ActivityFieldUserValue_valueId_userId_key" ON "ActivityFieldUserValue"("valueId", "userId");

-- CreateIndex
CREATE INDEX "ActivityComment_activityId_createdAt_idx" ON "ActivityComment"("activityId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "StoredFile_storageKey_key" ON "StoredFile"("storageKey");

-- CreateIndex
CREATE INDEX "StoredFile_uploadedByUserId_idx" ON "StoredFile"("uploadedByUserId");

-- CreateIndex
CREATE INDEX "StoredFile_deletedAt_idx" ON "StoredFile"("deletedAt");

-- CreateIndex
CREATE INDEX "StoredFileLink_ownerType_ownerId_kind_idx" ON "StoredFileLink"("ownerType", "ownerId", "kind");

-- CreateIndex
CREATE INDEX "StoredFileLink_fileId_idx" ON "StoredFileLink"("fileId");

-- CreateIndex
CREATE UNIQUE INDEX "StoredFileLink_fileId_ownerType_ownerId_kind_key" ON "StoredFileLink"("fileId", "ownerType", "ownerId", "kind");

-- AddForeignKey
ALTER TABLE "UserPreference" ADD CONSTRAINT "UserPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedFilter" ADD CONSTRAINT "SavedFilter_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedFilterShare" ADD CONSTRAINT "SavedFilterShare_savedFilterId_fkey" FOREIGN KEY ("savedFilterId") REFERENCES "SavedFilter"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedFilterShare" ADD CONSTRAINT "SavedFilterShare_sharedWithUserId_fkey" FOREIGN KEY ("sharedWithUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Favorite" ADD CONSTRAINT "Favorite_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserDirectoryAccount" ADD CONSTRAINT "UserDirectoryAccount_directoryId_fkey" FOREIGN KEY ("directoryId") REFERENCES "Directory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserDirectoryAccount" ADD CONSTRAINT "UserDirectoryAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_activityFlowSchemaId_fkey" FOREIGN KEY ("activityFlowSchemaId") REFERENCES "ActivityFlowSchema"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_activityTypeSchemeId_fkey" FOREIGN KEY ("activityTypeSchemeId") REFERENCES "ActivityTypeScheme"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Workspace"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_screenSchemeId_fkey" FOREIGN KEY ("screenSchemeId") REFERENCES "ScreenScheme"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceRolePermission" ADD CONSTRAINT "WorkspaceRolePermission_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES "Permission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceRolePermission" ADD CONSTRAINT "WorkspaceRolePermission_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceMembership" ADD CONSTRAINT "WorkspaceMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceMembership" ADD CONSTRAINT "WorkspaceMembership_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspacePreference" ADD CONSTRAINT "WorkspacePreference_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Board" ADD CONSTRAINT "Board_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Board" ADD CONSTRAINT "Board_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoardColumn" ADD CONSTRAINT "BoardColumn_boardId_fkey" FOREIGN KEY ("boardId") REFERENCES "Board"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoardColumnStatusMapping" ADD CONSTRAINT "BoardColumnStatusMapping_boardColumnId_fkey" FOREIGN KEY ("boardColumnId") REFERENCES "BoardColumn"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoardColumnStatusMapping" ADD CONSTRAINT "BoardColumnStatusMapping_boardId_fkey" FOREIGN KEY ("boardId") REFERENCES "Board"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoardColumnStatusMapping" ADD CONSTRAINT "BoardColumnStatusMapping_statusId_fkey" FOREIGN KEY ("statusId") REFERENCES "ActivityStatus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PasswordToken" ADD CONSTRAINT "PasswordToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessRequest" ADD CONSTRAINT "AccessRequest_reviewedBy_fkey" FOREIGN KEY ("reviewedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityTypeSchemeLevel" ADD CONSTRAINT "ActivityTypeSchemeLevel_schemeId_fkey" FOREIGN KEY ("schemeId") REFERENCES "ActivityTypeScheme"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityTypeSchemeAssignment" ADD CONSTRAINT "ActivityTypeSchemeAssignment_schemeLevelId_fkey" FOREIGN KEY ("schemeLevelId") REFERENCES "ActivityTypeSchemeLevel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityTypeSchemeAssignment" ADD CONSTRAINT "ActivityTypeSchemeAssignment_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "ActivityType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFlowVersion" ADD CONSTRAINT "ActivityFlowVersion_flowId_fkey" FOREIGN KEY ("flowId") REFERENCES "ActivityFlow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFlowVersion" ADD CONSTRAINT "ActivityFlowVersion_lastEditedByUserId_fkey" FOREIGN KEY ("lastEditedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFlowVersion" ADD CONSTRAINT "ActivityFlowVersion_publishedByUserId_fkey" FOREIGN KEY ("publishedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFlowNodeVersion" ADD CONSTRAINT "ActivityFlowNodeVersion_flowVersionId_fkey" FOREIGN KEY ("flowVersionId") REFERENCES "ActivityFlowVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFlowNodeVersion" ADD CONSTRAINT "ActivityFlowNodeVersion_statusId_fkey" FOREIGN KEY ("statusId") REFERENCES "ActivityStatus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFlowTransitionVersion" ADD CONSTRAINT "ActivityFlowTransitionVersion_flowVersionId_fkey" FOREIGN KEY ("flowVersionId") REFERENCES "ActivityFlowVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFlowTransitionVersion" ADD CONSTRAINT "ActivityFlowTransitionVersion_fromNodeId_fkey" FOREIGN KEY ("fromNodeId") REFERENCES "ActivityFlowNodeVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFlowTransitionVersion" ADD CONSTRAINT "ActivityFlowTransitionVersion_toNodeId_fkey" FOREIGN KEY ("toNodeId") REFERENCES "ActivityFlowNodeVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFlowNode" ADD CONSTRAINT "ActivityFlowNode_flowId_fkey" FOREIGN KEY ("flowId") REFERENCES "ActivityFlow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFlowNode" ADD CONSTRAINT "ActivityFlowNode_statusId_fkey" FOREIGN KEY ("statusId") REFERENCES "ActivityStatus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFlowTransition" ADD CONSTRAINT "ActivityFlowTransition_flowId_fkey" FOREIGN KEY ("flowId") REFERENCES "ActivityFlow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFlowTransition" ADD CONSTRAINT "ActivityFlowTransition_fromNodeId_fkey" FOREIGN KEY ("fromNodeId") REFERENCES "ActivityFlowNode"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFlowTransition" ADD CONSTRAINT "ActivityFlowTransition_toNodeId_fkey" FOREIGN KEY ("toNodeId") REFERENCES "ActivityFlowNode"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFlowSchema" ADD CONSTRAINT "ActivityFlowSchema_activityTypeSchemeId_fkey" FOREIGN KEY ("activityTypeSchemeId") REFERENCES "ActivityTypeScheme"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFlowAssignment" ADD CONSTRAINT "ActivityFlowAssignment_activityTypeId_fkey" FOREIGN KEY ("activityTypeId") REFERENCES "ActivityType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFlowAssignment" ADD CONSTRAINT "ActivityFlowAssignment_flowId_fkey" FOREIGN KEY ("flowId") REFERENCES "ActivityFlow"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFlowAssignment" ADD CONSTRAINT "ActivityFlowAssignment_flowSchemaId_fkey" FOREIGN KEY ("flowSchemaId") REFERENCES "ActivityFlowSchema"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_activityTypeId_fkey" FOREIGN KEY ("activityTypeId") REFERENCES "ActivityType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_currentStatusId_fkey" FOREIGN KEY ("currentStatusId") REFERENCES "ActivityStatus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Activity"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityEvent" ADD CONSTRAINT "ActivityEvent_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityEvent" ADD CONSTRAINT "ActivityEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FieldOption" ADD CONSTRAINT "FieldOption_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "FieldDefinition"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FieldSchemeField" ADD CONSTRAINT "FieldSchemeField_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "FieldDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FieldSchemeField" ADD CONSTRAINT "FieldSchemeField_fieldSchemeId_fkey" FOREIGN KEY ("fieldSchemeId") REFERENCES "FieldScheme"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScreenField" ADD CONSTRAINT "ScreenField_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "FieldDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScreenField" ADD CONSTRAINT "ScreenField_screenId_fkey" FOREIGN KEY ("screenId") REFERENCES "Screen"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScreenFieldLayoutSettings" ADD CONSTRAINT "ScreenFieldLayoutSettings_screenFieldId_fkey" FOREIGN KEY ("screenFieldId") REFERENCES "ScreenField"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScreenScheme" ADD CONSTRAINT "ScreenScheme_activityTypeSchemeId_fkey" FOREIGN KEY ("activityTypeSchemeId") REFERENCES "ActivityTypeScheme"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScreenScheme" ADD CONSTRAINT "ScreenScheme_fieldSchemeId_fkey" FOREIGN KEY ("fieldSchemeId") REFERENCES "FieldScheme"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScreenAssignment" ADD CONSTRAINT "ScreenAssignment_activityTypeId_fkey" FOREIGN KEY ("activityTypeId") REFERENCES "ActivityType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScreenAssignment" ADD CONSTRAINT "ScreenAssignment_screenId_fkey" FOREIGN KEY ("screenId") REFERENCES "Screen"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScreenAssignment" ADD CONSTRAINT "ScreenAssignment_screenSchemeId_fkey" FOREIGN KEY ("screenSchemeId") REFERENCES "ScreenScheme"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFieldValue" ADD CONSTRAINT "ActivityFieldValue_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFieldValue" ADD CONSTRAINT "ActivityFieldValue_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "FieldDefinition"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFieldValue" ADD CONSTRAINT "ActivityFieldValue_optionId_fkey" FOREIGN KEY ("optionId") REFERENCES "FieldOption"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFieldValue" ADD CONSTRAINT "ActivityFieldValue_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFieldOptionValue" ADD CONSTRAINT "ActivityFieldOptionValue_optionId_fkey" FOREIGN KEY ("optionId") REFERENCES "FieldOption"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFieldOptionValue" ADD CONSTRAINT "ActivityFieldOptionValue_valueId_fkey" FOREIGN KEY ("valueId") REFERENCES "ActivityFieldValue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFieldUserValue" ADD CONSTRAINT "ActivityFieldUserValue_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityFieldUserValue" ADD CONSTRAINT "ActivityFieldUserValue_valueId_fkey" FOREIGN KEY ("valueId") REFERENCES "ActivityFieldValue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityComment" ADD CONSTRAINT "ActivityComment_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityComment" ADD CONSTRAINT "ActivityComment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoredFile" ADD CONSTRAINT "StoredFile_uploadedByUserId_fkey" FOREIGN KEY ("uploadedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoredFileLink" ADD CONSTRAINT "StoredFileLink_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "StoredFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
