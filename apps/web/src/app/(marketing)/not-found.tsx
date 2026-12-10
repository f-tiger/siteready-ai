import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[70vh] max-w-2xl flex-col items-center justify-center px-6 text-center">
      <p className="text-sm font-semibold uppercase tracking-wider text-indigo-400">404</p>
      <h1 className="mt-2 text-2xl font-bold text-slate-100">Page or Digital Product Passport Not Found</h1>
      <p className="mt-3 text-sm text-slate-400">
        The requested resource or GS1 Digital Link identifier does not match an active record for this host.
      </p>
      <Link
        href="/"
        className="mt-6 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
      >
        Return to SiteReady AI
      </Link>
    </main>
  );
}
