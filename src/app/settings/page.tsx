import { prisma } from "@/lib/db";
import { NewHuaweiAppForm } from "@/components/NewHuaweiAppForm";
import { AiSettingsForm } from "@/components/AiSettingsForm";
import { AppTemplateForm } from "@/components/AppTemplateForm";
import { RuntimeCredentialsForm } from "@/components/RuntimeCredentialsForm";
import { ScreenshotStyleForm } from "@/components/ScreenshotStyleForm";

export const dynamic = "force-dynamic";

const CATEGORIES = [
  { id: 2, label: "Apps · Tools" },
  { id: 3, label: "Apps · Productivity" },
  { id: 4, label: "Apps · Communication" },
  { id: 6, label: "Apps · Social" },
  { id: 7, label: "Apps · Lifestyle" },
  { id: 8, label: "Apps · Entertainment" },
  { id: 14, label: "Games · Casual" },
  { id: 15, label: "Games · Arcade" },
  { id: 16, label: "Games · Puzzle" },
  { id: 17, label: "Games · Action" },
];

export default async function SettingsPage() {
  const apps = await prisma.huaweiApp.findMany({ orderBy: { createdAt: "desc" } });

  return (
    <div className="space-y-8">
      <section className="card">
        <h2 className="mb-1 text-lg font-semibold">AI models</h2>
        <p className="mb-4 text-sm text-neutral-500">
          DuckCoding generates Huawei ASO metadata and a consistent four-image screenshot campaign.
          Configure separate text and image keys and change either model when needed.
        </p>
        <AiSettingsForm />
      </section>

      <section className="card">
        <h2 className="mb-1 text-lg font-semibold">Default screenshot style</h2>
        <p className="mb-4 text-sm text-neutral-500">
          Choose the visual direction applied automatically to every new AI screenshot campaign.
          Add custom direction to refine a preset, or choose Custom style to use only your text.
        </p>
        <ScreenshotStyleForm />
      </section>

      <section className="card">
        <h2 className="mb-1 text-lg font-semibold">Publish template (auto-applied after every upload)</h2>
        <p className="mb-4 text-sm text-neutral-500">
          These values are applied automatically after each APK upload: category, device types,
          payment, privacy policy, distribution countries, content rating questionnaire, AI
          declaration, and release timing. Use &quot;Full auto&quot; for a one-click preset or
          customize each field. Enable &quot;Auto-submit&quot; to skip the Huawei console entirely.
        </p>
        <AppTemplateForm />
      </section>

      <section className="card">
        <h2 className="mb-1 text-lg font-semibold">Runtime credentials</h2>
        <p className="mb-4 text-sm text-neutral-500">
          Database values override environment variables. Secret values are never returned to the browser;
          leave a secret blank to keep its current value.
        </p>
        <RuntimeCredentialsForm />
      </section>

      <section className="card">
        <h2 className="mb-4 text-lg font-semibold">Huawei apps ({apps.length})</h2>
        {apps.length === 0 ? (
          <p className="mb-4 text-sm text-neutral-500">
            You haven&apos;t registered any Huawei apps yet. Create one in the Huawei console first, then add it here.
          </p>
        ) : (
          <table className="mb-4 w-full text-sm">
            <thead className="text-left text-neutral-600">
              <tr>
                <th className="py-2">App</th>
                <th className="py-2">Package</th>
                <th className="py-2">AGC App ID</th>
                <th className="py-2">Category</th>
              </tr>
            </thead>
            <tbody>
              {apps.map((a) => (
                <tr key={a.id} className="border-t">
                  <td className="py-2">{a.displayName}</td>
                  <td className="py-2 font-mono text-xs">{a.packageName}</td>
                  <td className="py-2 font-mono text-xs">{a.agcAppId}</td>
                  <td className="py-2">{CATEGORIES.find((c) => c.id === a.category)?.label ?? a.category}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <h3 className="mb-2 text-sm font-medium">Add new app</h3>
        <NewHuaweiAppForm categories={CATEGORIES} />
      </section>
    </div>
  );
}
