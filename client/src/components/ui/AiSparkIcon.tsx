type AiSparkIconProps = {
  className?: string;
  title?: string;
};

/** VIANova IA: una V que une dos alas con una aguja de brújula en el centro. */
export default function AiSparkIcon({ className, title }: AiSparkIconProps) {
  return (
    <svg viewBox="0 0 32 32" fill="currentColor" className={className}
      role={title ? "img" : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      {title && <title>{title}</title>}
      <path d="M1 6.2c4.9.6 9.1 2.4 12.5 6.2L16 21l2.5-8.6C21.9 8.6 26.1 6.8 31 6.2c-.9 4.3-3.6 7.1-8.4 8.8l-5.4 13a1.3 1.3 0 0 1-2.4 0L9.4 15C4.6 13.3 1.9 10.5 1 6.2Z" />
      <path d="m16 1.5 2.75 5.4L16 13l-2.75-6.1zM4 15.4l4.1 1.9 2.9 6C7.4 21.7 5.2 19 4 15.4Zm24 0-4.1 1.9-2.9 6c3.6-1.6 5.8-4.3 7-7.9Z" />
    </svg>
  );
}
