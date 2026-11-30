import { AuthGate } from "@/components/auth-gate";
import { Home } from "@/components/home";
import { NativeRouteRestore } from "@/components/native-route-restore";

export default function Page() {
  return (
    <NativeRouteRestore>
      <AuthGate>
        <Home />
      </AuthGate>
    </NativeRouteRestore>
  );
}
