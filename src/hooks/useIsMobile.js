import { useState, useEffect } from "react";

/**
 * Lightweight hook to conditionally render either Desktop Table or Mobile Cards,
 * avoiding mounting both views in the DOM simultaneously.
 */
export function useIsMobile(breakpointPx = 768) {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth < breakpointPx : false
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia(`(max-width: ${breakpointPx - 1}px)`);
    const onChange = (e) => setIsMobile(e.matches);
    setIsMobile(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [breakpointPx]);

  return isMobile;
}

export default useIsMobile;
