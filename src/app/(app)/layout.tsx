import Nav from "@/components/Nav";

export const dynamic = "force-dynamic";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen md:pl-64">
      <Nav />
      <main className="mx-auto max-w-4xl p-4 pb-28 md:p-8 md:pb-12">
        {children}
      </main>
    </div>
  );
}