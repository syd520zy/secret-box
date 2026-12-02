export function isImage(file: { content_type?: string; file_name: string }): boolean {
  return file.content_type ? file.content_type.startsWith("image/") : /\.(png|jpe?g|webp)$/i.test(file.file_name);
}

export function fileSize(size?: number): string {
  if (!size) return "大小未知";
  return size < 1024 * 1024 ? `${Math.ceil(size / 1024)} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`;
}
