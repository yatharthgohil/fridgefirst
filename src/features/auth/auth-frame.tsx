import Link from "next/link";
import type { ReactNode } from "react";
import "./auth-frame.css";

export function AuthFrame({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <main className="auth-page">
      <aside className="auth-story" aria-label="Welcome to FridgeFirst">
        <Link href="/" className="auth-brand">
          <span aria-hidden="true" />
          FridgeFirst
        </Link>
        <div className="auth-story-copy">
          <span className="auth-kicker">
            A LITTLE LESS WASTE. A LOT MORE POSSIBILITY.
          </span>
          <h2>
            Good food.
            <br />
            Already yours.
          </h2>
          <p>
            Keep track of what you have. Find something delicious to make. Enjoy
            every last bit.
          </p>
          <div className="auth-story-tags">
            <span>Know your pantry</span>
            <span>Cook with a plan</span>
          </div>
        </div>
        <p className="auth-story-footer">
          Made for real kitchens, and the food in them.
        </p>
      </aside>
      <section className="auth-form-side" aria-labelledby="auth-heading">
        <div className="auth-form-card">
          <Link href="/" className="auth-mobile-brand">
            FridgeFirst
          </Link>
          <span className="auth-kicker">WELCOME TO YOUR NEXT GOOD MEAL</span>
          <h1 id="auth-heading">{title}</h1>
          <p className="auth-description">{description}</p>
          {children}
          <p className="auth-footer">
            Your pantry is private. Your next meal is full of possibility.
          </p>
        </div>
      </section>
    </main>
  );
}
