import Nav from "@/components/Nav";
import InstallApp from "@/components/InstallApp";
import StudyEngine from "@/components/StudyEngine";
import FocusChip from "@/components/FocusChip";
import GamificationRoot from "@/components/GamificationRoot";
import SocialEngine from "@/components/SocialEngine";
import SocialNotificationsEngine from "@/components/SocialNotificationsEngine";
import CoinRequestInbox from "@/components/CoinRequestInbox";
import ChallengeHub from "@/components/ChallengeHub";
import PrivacyLockBanner from "@/components/PrivacyLockBanner";
import { EngineeringThemeProvider } from "@/components/EngineeringThemeProvider";
import { MiniTimerProvider } from "@/components/MiniTimer";
import { FocusMusicProvider } from "@/components/FocusMusicProvider";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <EngineeringThemeProvider>
      <MiniTimerProvider>
        <FocusMusicProvider>
          <div className="min-h-screen pt-[env(safe-area-inset-top)] md:pl-64">
            <Nav />
            <InstallApp />
            <StudyEngine />
            <SocialEngine />
            <SocialNotificationsEngine />
            <CoinRequestInbox />
            <ChallengeHub />
            <GamificationRoot />
            <main className="mx-auto max-w-4xl p-4 pb-28 md:p-8 md:pb-12">
              <PrivacyLockBanner />
              {children}
            </main>
            <FocusChip />
          </div>
        </FocusMusicProvider>
      </MiniTimerProvider>
    </EngineeringThemeProvider>
  );
}
