"use client";

/**
 * Root error boundary — must not depend on locale layout or NextIntl/Session providers.
 * See https://nextjs.org/docs/app/building-your-application/routing/error-handling#global-error
 */
export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body>
        <main style={{ margin: "2rem", fontFamily: "system-ui, sans-serif" }}>
          <h1>Diamond Rent Car</h1>
          <p>Something went wrong. You can try again or return to the app.</p>
          <button type="button" onClick={() => reset()}>
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}