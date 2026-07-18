import { Suspense } from "react";
import { LoginForm } from "@/components/LoginForm";

export default function LoginPage() {
  return <div className="mx-auto mt-16 max-w-md rounded-lg border border-neutral-200 bg-white p-8 shadow-sm">
    <h1 className="text-2xl font-semibold">Dashboard login</h1>
    <p className="mb-6 mt-1 text-sm text-neutral-500">Sign in to manage publishing and runtime credentials.</p>
    <Suspense fallback={<p className="text-sm text-neutral-500">Loading…</p>}><LoginForm /></Suspense>
  </div>;
}
