export type WikiAttachmentListItem = {
  attachmentId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  hasPreview: boolean;
  isImage: boolean;
  uploadedBy: { id: string; name: string };
};

export type WikiAttachmentUploadResult = WikiAttachmentListItem;
