import type { ReactNode } from "react";
import { BottomNav, SideNav } from "./BottomNav";
import { FloatingBotChat } from "./FloatingBotChat";

export function Layout({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <div className="min-h-[100dvh] bg-paper">
      <SideNav />
      <div className="md:pl-56">
        <main className="mx-auto w-full max-w-2xl px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-6 md:px-8 md:pb-10 md:pt-8">
          {title && (
            <h1 className="mb-5 font-display text-2xl font-semibold text-ink">{title}</h1>
          )}
          {children}
        </main>
      </div>
      <FloatingBotChat />
      <BottomNav />
    </div>
  );
}
