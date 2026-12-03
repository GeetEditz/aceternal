"use client";

import { useEffect } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

/*
 * Scroll motion for the whole page, in one place:
 * - every `.rv` element rises in, softly unblurring, as it enters the viewport (staggered when they arrive together);
 * - every `.split` heading is cut into words that rise out of a mask, scrubbed by the scroll with a short lag;
 * - the office screenshot, `[data-flatten]`, starts tilted back and lies flat as you scroll to it.
 * Nothing moves when the visitor prefers reduced motion.
 */
export function Motion() {
  useEffect(() => {
    gsap.registerPlugin(ScrollTrigger);
    const media = gsap.matchMedia();

    media.add("(prefers-reduced-motion: no-preference)", () => {
      ScrollTrigger.batch(".rv", {
        start: "top 88%",
        once: true,
        onEnter: (batch) =>
          gsap.to(batch, {
            opacity: 1,
            y: 0,
            filter: "blur(0px)",
            duration: 1.4,
            ease: "power3.out",
            stagger: 0.09,
            overwrite: true,
          }),
      });

      const restore: Array<() => void> = [];
      gsap.utils.toArray<HTMLElement>(".split").forEach((heading) => {
        const original = heading.innerHTML;
        restore.push(() => (heading.innerHTML = original));
        splitWords(heading);
        gsap.fromTo(
          heading.querySelectorAll(".word-in"),
          { yPercent: 115, rotate: 7, opacity: 0 },
          {
            yPercent: 0,
            rotate: 0,
            opacity: 1,
            ease: "power2.out",
            stagger: 0.12,
            scrollTrigger: { trigger: heading, start: "top 95%", end: "top 55%", scrub: 1.1 },
          },
        );
      });

      gsap.utils.toArray<HTMLElement>("[data-flatten]").forEach((el) => {
        gsap.fromTo(
          el,
          { rotateX: 18, scale: 0.92 },
          {
            rotateX: 0,
            scale: 1,
            ease: "none",
            scrollTrigger: { trigger: el, start: "top 95%", end: "top 20%", scrub: 0.4 },
          },
        );
      });

      // Put the headings' original markup back when the media query stops matching or on unmount.
      return () => restore.forEach((undo) => undo());
    });

    return () => media.revert();
  }, []);

  return null;
}

/* Wraps each word of an element's text in a mask (keeping <br> and inline elements), for the heading reveal. */
function splitWords(root: HTMLElement) {
  const texts: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  for (const text of texts) {
    const parts = (text.textContent ?? "").split(/(\s+)/);
    const frag = document.createDocumentFragment();
    for (const part of parts) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        frag.append(" ");
        continue;
      }
      const mask = document.createElement("span");
      mask.className = "word-mask";
      const inner = document.createElement("span");
      inner.className = "word-in";
      inner.textContent = part;
      mask.append(inner);
      frag.append(mask);
    }
    text.replaceWith(frag);
  }
}
