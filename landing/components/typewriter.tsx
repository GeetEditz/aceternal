"use client";

import { useEffect, useState } from "react";

/*
 * Types a word, holds it, deletes it and types the next, with a blinking cursor.
 * The first word is what screen readers (and reduced-motion visitors) get.
 */
const TYPE_MS = 95;
const DELETE_MS = 45;
const HOLD_MS = 2200;
const START_MS = 900;

export function Typewriter({ words, className }: { words: string[]; className?: string }) {
  const first = words[0] ?? "";
  const [text, setText] = useState("");
  const [still, setStill] = useState(false);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setText(first);
      setStill(true);
      return;
    }
    let word = 0;
    let shown = 0;
    let deleting = false;
    let timer = 0;

    const tick = () => {
      const target = words[word] ?? "";
      if (!deleting) {
        shown += 1;
        setText(target.slice(0, shown));
        if (shown >= target.length) {
          deleting = true;
          timer = window.setTimeout(tick, HOLD_MS);
          return;
        }
        timer = window.setTimeout(tick, TYPE_MS);
      } else {
        shown -= 1;
        setText(target.slice(0, shown));
        if (shown <= 0) {
          deleting = false;
          word = (word + 1) % words.length;
          timer = window.setTimeout(tick, 260);
          return;
        }
        timer = window.setTimeout(tick, DELETE_MS);
      }
    };

    timer = window.setTimeout(tick, START_MS);
    return () => window.clearTimeout(timer);
  }, [words, first]);

  return (
    <span className={className}>
      <span className="sr-only">{first}</span>
      <span aria-hidden className="whitespace-nowrap">
        {text}
        <span className={`caret ${still ? "" : "caret-blink"}`} />
      </span>
    </span>
  );
}
