import { redirect } from "next/navigation";

// /pomodoro redirects to /study (keeps the manifest shortcut URL working too)
export default function PomodoroRedirect() {
  redirect("/study");
}
