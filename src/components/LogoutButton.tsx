"use client";
export function LogoutButton() {
  async function logout() {
    const response = await fetch("/api/auth/logout", { method: "POST" });
    if (response.ok) window.location.assign("/login");
  }
  return <button type="button" onClick={logout} className="hover:underline">Sign out</button>;
}
