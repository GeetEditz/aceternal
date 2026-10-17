import { motion } from "framer-motion";

export function ThinkingDots({ color }: { color: string }) {
  return (
    <span className="inline-flex shrink-0 gap-1" aria-label="working">
      {[0, 1, 2].map((i) => (
        <motion.span
          key={i}
          className="size-1.5 rounded-full"
          style={{ backgroundColor: color }}
          animate={{ opacity: [0.25, 1, 0.25] }}
          transition={{ duration: 1, repeat: Infinity, delay: i * 0.18 }}
        />
      ))}
    </span>
  );
}
