import Link from "next/link";
import { IconGameCreator } from "@/components/IconGameCreator";

export default function IconCreatorPage() {
  return (
    <div className="space-y-6">
      <div>
        <Link href="/" className="text-sm text-brand hover:underline">← Dashboard</Link>
        <h1 className="mt-2 text-2xl font-bold">Icon Game Creator</h1>
        <p className="mt-1 max-w-2xl text-sm text-neutral-500">
          Enter your game name, pick an art direction, and generate a store-ready square icon with DuckCoding AI.
        </p>
      </div>
      <IconGameCreator />
    </div>
  );
}
