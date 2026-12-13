"use client";

import { useEffect } from "react";

// Jemné animace landing page při scrollu. Prvky s atributem data-reveal se
// skryjí až tady (html[data-motion]), takže bez JavaScriptu a při
// „omezit pohyb“ je stránka hned celá vidět. Každý prvek se ukáže jednou
// (data-shown) a pak se přestane sledovat.
export function LandingMotion() {
  useEffect(() => {
    const root = document.documentElement;
    if (!("IntersectionObserver" in window)) return;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    let observer: IntersectionObserver | undefined;

    const updateMotion = () => {
      observer?.disconnect();
      root.removeAttribute("data-motion");
      if (preference.matches) return;

      const nextObserver = new IntersectionObserver(
        (entries, activeObserver) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            entry.target.setAttribute("data-shown", "");
            activeObserver.unobserve(entry.target);
          }
        },
        { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
      );

      observer = nextObserver;
      document
        .querySelectorAll("[data-reveal]:not([data-shown])")
        .forEach((element) => nextObserver.observe(element));
      root.setAttribute("data-motion", "");
    };
    const nav = document.querySelector<HTMLElement>("[data-sections]");
    const links = Array.from(
      nav?.querySelectorAll<HTMLAnchorElement>("a") ?? [],
    );
    const sections = Array.from(document.querySelectorAll("main section[id]"));
    let frame = 0;
    const markSection = () => {
      frame = 0;
      const y = window.innerHeight * 0.32;
      const current = sections.find((el) => {
        const r = el.getBoundingClientRect();
        return r.top <= y && r.bottom > y;
      });
      for (const link of links) {
        if (current && link.hash === "#" + current.id)
          link.setAttribute("aria-current", "location");
        else link.removeAttribute("aria-current");
      }
    };
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(markSection);
    };
    markSection();
    window.addEventListener("scroll", queue, { passive: true });
    window.addEventListener("resize", queue);
    updateMotion();
    preference.addEventListener("change", updateMotion);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", queue);
      window.removeEventListener("resize", queue);
      preference.removeEventListener("change", updateMotion);
      observer?.disconnect();
      root.removeAttribute("data-motion");
    };
  }, []);
  return null;
}
