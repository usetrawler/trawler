"use client";
import { useEffect, useRef } from "react";

export function CurrentTab({ href, className, children }: { href: string; className: string; children: React.ReactNode }) {
  const link = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    link.current?.scrollIntoView({ inline: "center", block: "nearest" });
  }, []);
  return <a ref={link} href={href} aria-current="page" className={className}>{children}</a>;
}
