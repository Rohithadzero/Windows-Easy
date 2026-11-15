declare module 'heic-convert' {
  const convert: (o: { buffer: Buffer; format: 'PNG' | 'JPEG'; quality?: number }) => Promise<ArrayBuffer>
  export default convert
}
