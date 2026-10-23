-- NG-727-P1: enabling forms schema, code registry, and activity provenance

CREATE TYPE "ActivityFormAccess" AS ENUM ('INTERNAL', 'PUBLIC');

CREATE TYPE "ActivityFormStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'DISABLED');

CREATE TABLE "ActivityFormCode" (
    "code" TEXT NOT NULL,
    "retiredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivityFormCode_pkey" PRIMARY KEY ("code")
);

CREATE TABLE "ActivityForm" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "activityTypeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "access" "ActivityFormAccess" NOT NULL DEFAULT 'INTERNAL',
    "status" "ActivityFormStatus" NOT NULL DEFAULT 'DRAFT',
    "configVersion" INTEGER NOT NULL DEFAULT 1,
    "defaultCreatorUserId" TEXT,
    "allowRepeatSubmissions" BOOLEAN NOT NULL DEFAULT true,
    "allowRegistration" BOOLEAN NOT NULL DEFAULT false,
    "successMessage" TEXT,
    "unavailableMessage" TEXT,
    "confirmationBody" TEXT,
    "disabledReason" TEXT,
    "createdByUserId" TEXT,
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityForm_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ActivityFormField" (
    "id" TEXT NOT NULL,
    "formId" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "label" TEXT,
    "helpText" TEXT,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "defaultValue" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityFormField_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ActivityFormFieldOption" (
    "id" TEXT NOT NULL,
    "formFieldId" TEXT NOT NULL,
    "optionId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "ActivityFormFieldOption_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ActivityFormPreviewToken" (
    "id" TEXT NOT NULL,
    "formId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivityFormPreviewToken_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ActivityFormSubmission" (
    "id" TEXT NOT NULL,
    "formId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivityFormSubmission_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ActivityFormSubmissionEmailGuard" (
    "id" TEXT NOT NULL,
    "formId" TEXT NOT NULL,
    "normalizedEmail" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivityFormSubmissionEmailGuard_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "Activity" ADD COLUMN "formCode" TEXT;
ALTER TABLE "Activity" ADD COLUMN "externalEmail" TEXT;
ALTER TABLE "Activity" ADD COLUMN "privacyAcceptedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "ActivityForm_code_key" ON "ActivityForm"("code");
CREATE INDEX "ActivityForm_workspaceId_updatedAt_idx" ON "ActivityForm"("workspaceId", "updatedAt");
CREATE INDEX "ActivityForm_status_idx" ON "ActivityForm"("status");
CREATE INDEX "ActivityForm_activityTypeId_idx" ON "ActivityForm"("activityTypeId");
CREATE INDEX "ActivityForm_defaultCreatorUserId_idx" ON "ActivityForm"("defaultCreatorUserId");

CREATE UNIQUE INDEX "ActivityFormField_formId_fieldId_key" ON "ActivityFormField"("formId", "fieldId");
CREATE UNIQUE INDEX "ActivityFormField_formId_position_key" ON "ActivityFormField"("formId", "position");
CREATE INDEX "ActivityFormField_fieldId_idx" ON "ActivityFormField"("fieldId");

CREATE UNIQUE INDEX "ActivityFormFieldOption_formFieldId_optionId_key" ON "ActivityFormFieldOption"("formFieldId", "optionId");
CREATE UNIQUE INDEX "ActivityFormFieldOption_formFieldId_position_key" ON "ActivityFormFieldOption"("formFieldId", "position");
CREATE INDEX "ActivityFormFieldOption_optionId_idx" ON "ActivityFormFieldOption"("optionId");

CREATE UNIQUE INDEX "ActivityFormPreviewToken_tokenHash_key" ON "ActivityFormPreviewToken"("tokenHash");
CREATE INDEX "ActivityFormPreviewToken_formId_expiresAt_idx" ON "ActivityFormPreviewToken"("formId", "expiresAt");

CREATE UNIQUE INDEX "ActivityFormSubmission_formId_idempotencyKey_key" ON "ActivityFormSubmission"("formId", "idempotencyKey");
CREATE INDEX "ActivityFormSubmission_activityId_idx" ON "ActivityFormSubmission"("activityId");

CREATE UNIQUE INDEX "ActivityFormSubmissionEmailGuard_formId_normalizedEmail_key" ON "ActivityFormSubmissionEmailGuard"("formId", "normalizedEmail");
CREATE INDEX "ActivityFormSubmissionEmailGuard_activityId_idx" ON "ActivityFormSubmissionEmailGuard"("activityId");

CREATE INDEX "Activity_formCode_idx" ON "Activity"("formCode");

ALTER TABLE "ActivityForm" ADD CONSTRAINT "ActivityForm_code_fkey" FOREIGN KEY ("code") REFERENCES "ActivityFormCode"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ActivityForm" ADD CONSTRAINT "ActivityForm_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ActivityForm" ADD CONSTRAINT "ActivityForm_activityTypeId_fkey" FOREIGN KEY ("activityTypeId") REFERENCES "ActivityType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ActivityForm" ADD CONSTRAINT "ActivityForm_defaultCreatorUserId_fkey" FOREIGN KEY ("defaultCreatorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ActivityForm" ADD CONSTRAINT "ActivityForm_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ActivityForm" ADD CONSTRAINT "ActivityForm_updatedByUserId_fkey" FOREIGN KEY ("updatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ActivityFormField" ADD CONSTRAINT "ActivityFormField_formId_fkey" FOREIGN KEY ("formId") REFERENCES "ActivityForm"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ActivityFormField" ADD CONSTRAINT "ActivityFormField_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "FieldDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ActivityFormFieldOption" ADD CONSTRAINT "ActivityFormFieldOption_formFieldId_fkey" FOREIGN KEY ("formFieldId") REFERENCES "ActivityFormField"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ActivityFormFieldOption" ADD CONSTRAINT "ActivityFormFieldOption_optionId_fkey" FOREIGN KEY ("optionId") REFERENCES "FieldOption"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ActivityFormPreviewToken" ADD CONSTRAINT "ActivityFormPreviewToken_formId_fkey" FOREIGN KEY ("formId") REFERENCES "ActivityForm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ActivityFormSubmission" ADD CONSTRAINT "ActivityFormSubmission_formId_fkey" FOREIGN KEY ("formId") REFERENCES "ActivityForm"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ActivityFormSubmission" ADD CONSTRAINT "ActivityFormSubmission_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ActivityFormSubmissionEmailGuard" ADD CONSTRAINT "ActivityFormSubmissionEmailGuard_formId_fkey" FOREIGN KEY ("formId") REFERENCES "ActivityForm"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ActivityFormSubmissionEmailGuard" ADD CONSTRAINT "ActivityFormSubmissionEmailGuard_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;
