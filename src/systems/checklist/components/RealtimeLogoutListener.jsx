import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import supabase from "../../../SupabaseClient";

const RealtimeLogoutListener = () => {
  const navigate = useNavigate();

  // ✅ Ask notification permission
  useEffect(() => {
    if ("Notification" in window) {
      Notification.requestPermission();
    }
  }, []);

  // ✅ Visibility-aware polling for current user's status & role (60s + focus)
  useEffect(() => {
    const username = localStorage.getItem("user-name");
    const userId = localStorage.getItem("user-id");
    if (!username || !userId) return;

    const checkStatus = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const { data, error } = await supabase
          .from("users")
          .select("status, role")
          .eq("user_name", username)
          .maybeSingle();

        if (error) return;
        const isDeleted = !data;
        const isInactive = data?.status === "inactive";
        const currentRole = localStorage.getItem("role");
        const roleChanged = data?.role && currentRole && data.role !== currentRole;

        if (isDeleted || isInactive || roleChanged) {
          if (Notification.permission === "granted") {
            new Notification(isDeleted ? "Account Deleted" : "Account Deactivated", {
              body: isDeleted
                ? "Your account has been removed. You have been logged out."
                : "Your account has been deactivated. You have been logged out.",
              icon: "/logo.png",
            });
          }
          localStorage.clear();
          navigate("/login");
          window.location.reload();
        }
      } catch {
        // ignore transient network errors
      }
    };

    const interval = setInterval(checkStatus, 60_000);
    window.addEventListener("focus", checkStatus);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", checkStatus);
    };
  }, [navigate]);


  // ✅ Check user status on refresh
  useEffect(() => {
    const checkUserStatusOnLoad = async () => {
      const username = localStorage.getItem("user-name");
      if (!username) return;

      const { data } = await supabase
        .from("users")
        .select("status")
        .eq("user_name", username)
        .limit(1);

      const userDataResult = data && data.length > 0 ? data[0] : null;

      // If user doesn't exist (deleted) or is inactive, logout
      if (!userDataResult || userDataResult.status === "inactive") {
        localStorage.clear();
        navigate("/login");
        window.location.reload();
      }
    };

    checkUserStatusOnLoad();
  }, [navigate]);

  return null;
};

export default RealtimeLogoutListener;
