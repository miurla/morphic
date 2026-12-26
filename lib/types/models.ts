export type AttachmentType = 'image' | 'pdf'

export interface Model {
  id: string
  name: string
  provider: string
  providerId: string
  providerOptions?: Record<string, any>
  /** Attachment types the model accepts. Not set when unknown. */
  attachmentTypes?: AttachmentType[]
}
