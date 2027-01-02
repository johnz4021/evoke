/** What runs in a frame with a script (frame.ts), built, as text (vite.artifact.config.ts). */
declare module 'virtual:frame' {
  const runtime: string;
  export default runtime;
}
