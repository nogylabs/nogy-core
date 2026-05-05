export type ActivityAttachmentListItem = {
  attachmentId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  uploadedBy: { id: string; name: string };
  canDelete: boolean;
};

export function isPreviewableMime(mime: string): boolean {
  if (!mime) return false;
  const m = mime.toLowerCase();
  return m.startsWith('image/') || m === 'application/pdf';
}
