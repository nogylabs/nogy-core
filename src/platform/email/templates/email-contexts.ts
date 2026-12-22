/** Typed input for activation composer (NG-200). */
export type ActivationEmailContext = {
  activationUrl: string;
  expiryHours: number;
};

export type PasswordResetEmailContext = {
  resetUrl: string;
  expiryHours: number;
};

export type UserActivatedEmailContext = {
  displayName: string;
  loginUrl: string;
};

export type AccessRequestSubmittedEmailContext = {
  email: string;
  fullName: string;
  instanceUrl: string;
};

export type AccessRequestAdminEmailContext = {
  requesterName: string;
  requesterEmail: string;
  reason: string;
};

export type AccessRequestDecisionEmailContext = {
  email: string;
  fullName: string;
  decision: 'approved' | 'denied';
  notes?: string | null;
  instanceUrl: string;
};

export type CustomerDeskMessageContext = {
  subject: string;
  message: string;
  deskName: string;
};

export type BoardSharedEmailContext = {
  sharerEmail: string;
  boardName: string;
  boardUrl: string;
  workspaceName: string;
};
