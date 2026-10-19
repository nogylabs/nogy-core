-- NG-606: track portfolio-propagated GUEST memberships on child workspaces
ALTER TABLE "WorkspaceMembership" ADD COLUMN "syncedFromPortfolioId" TEXT;

CREATE INDEX "WorkspaceMembership_syncedFromPortfolioId_idx" ON "WorkspaceMembership"("syncedFromPortfolioId");
