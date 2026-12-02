import Nav from "@/components/Nav";
import InstallApp from "@/components/InstallApp";
import StudyEngine from "@/components/StudyEngine";
import FocusChip from "@/components/FocusChip";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen pt-[env(safe-area-inset-top)] md:pl-64">
      <Nav />
      <InstallApp />
      <StudyEngine />
      <main className="mx-auto max-w-4xl p-4 pb-28 md:p-8 md:pb-12">
        {children}
      </main>
      <FocusChip />
    </div>
  );
}