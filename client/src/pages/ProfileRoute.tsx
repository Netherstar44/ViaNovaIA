import { lazy, useEffect, useState } from "react";
import { Link, Redirect, useParams } from "wouter";
import AppLoader from "@/components/AppLoader";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { profileTarget, readSharedProfile, useOwnProfilePath, type SharedProfile } from "@/lib/public-profile";

const UserProfile = lazy(() => import("@/pages/UserProfile"));

function OwnLink() {
  const path = useOwnProfilePath();
  if (path === undefined) return <AppLoader variant="route" />;
  return <Redirect to={path || "/profile/preview"} replace />;
}

function ProfileCard({ profile }: { profile: SharedProfile | null }) {
  return (
    <main className="min-h-screen bg-background px-4 py-24 text-foreground">
      <section className="mx-auto max-w-md rounded-3xl border border-border bg-card p-6 text-card-foreground shadow-sm">
        <p className="text-sm font-semibold text-primary-ink">Perfil público de VIANova</p>
        <h1 className="mt-3 text-2xl font-bold [overflow-wrap:anywhere]">
          {profile ? profile.displayName : "Perfil no disponible"}
        </h1>
        {profile && <p className="mt-2 break-all font-mono text-sm">@{profile.handle}</p>}
        <Button asChild variant="outline" className="mt-6 rounded-xl">
          <Link href="/">Ir al inicio</Link>
        </Button>
      </section>
    </main>
  );
}

function SharedView({ handle }: { handle: string }) {
  const [profile, setProfile] = useState<SharedProfile | null>();
  useEffect(() => {
    const controller = new AbortController();
    readSharedProfile(handle, controller.signal).catch(() => null).then(value => {
      if (!controller.signal.aborted) setProfile(value);
    });
    return () => controller.abort();
  }, [handle]);

  if (profile === undefined) return <AppLoader variant="route" />;
  return <ProfileCard profile={profile} />;
}

export default function ProfileRoute({ preview = false }: { preview?: boolean }) {
  const { username } = useParams<{ username: string }>();
  const { user, loading } = useAuth();
  if (loading) return <AppLoader variant="route" />;
  if (preview && user) return <UserProfile username={user.username} />;

  const target = profileTarget(username || "", user?.username);
  // Al cambiar de cuenta o enlace se descarta la lectura anterior antes de pintar.
  const key = JSON.stringify([username, user?.username]);
  switch (target.kind) {
    case "alias": return <SharedView key={key} handle={target.handle} />;
    case "own": return <OwnLink key={key} />;
    case "legacy": return <UserProfile key={key} username={target.username} />;
    case "missing": return <ProfileCard profile={null} />;
  }
}
