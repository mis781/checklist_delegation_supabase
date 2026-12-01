import { useState, useEffect } from "react";
import { Bot, Play, RefreshCw, ChevronDown } from "lucide-react";
import {
  fetchAutoSubmitSetting,
  saveAutoSubmitSetting,
  runAutoSubmitForPreviousPeriod,
} from "../services/misApi";
import { formatRangeDisplay } from "../constants/misDefaults";
import { useMagicToast } from "../../../context/MagicToastContext";

export default function AutoSubmitControl({ onSubmitted }) {
  const { showToast } = useMagicToast();
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [period, setPeriod] = useState("weekly");
  const [running, setRunning] = useState(false);

  useEffect(() => {
    fetchAutoSubmitSetting().then((res) => {
      setEnabled(Boolean(res.enabled));
      setPeriod(res.period || "weekly");
    });
  }, []);

  const handleToggle = async (nextEnabled) => {
    setEnabled(nextEnabled);
    await saveAutoSubmitSetting({ enabled: nextEnabled, period });
    showToast?.(
      `Auto-submit ${nextEnabled ? "enabled" : "disabled"} (${period})`,
      "success",
    );
  };

  const handlePeriodChange = async (nextPeriod) => {
    setPeriod(nextPeriod);
    await saveAutoSubmitSetting({ enabled, period: nextPeriod });
  };

  const handleRunNow = async () => {
    try {
      setRunning(true);
      const res = await runAutoSubmitForPreviousPeriod({ period });
      showToast?.(
        `Auto-submitted ${res.count} commitments for ${formatRangeDisplay(res.range.startDate, res.range.endDate)} (manual rows preserved)`,
        "success",
      );
      onSubmitted?.();
      setOpen(false);
    } catch (err) {
      console.error("Auto-submit failed:", err);
      showToast?.("Auto-submit failed", "error");
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-xl border transition-all cursor-pointer ${
          enabled
            ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800"
            : "bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700"
        }`}
        title="Auto-Submit Closed Period Commitments"
      >
        <Bot className="w-3.5 h-3.5" />
        <span>Auto-Submit: {enabled ? "ON" : "OFF"}</span>
        <ChevronDown className="w-3 h-3" />
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-72 bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 p-4 z-40 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold text-slate-900 dark:text-white">
              Auto-Submit Setting
            </span>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => handleToggle(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                {enabled ? "Enabled" : "Disabled"}
              </span>
            </label>
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            Saves closed-period scores as <span className="font-bold">AUTO</span> commitments. Skips Target 0 and never overwrites <span className="font-bold">MANUAL</span> entries.
          </p>

          <div className="flex items-center gap-2">
            {["weekly", "monthly"].map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => handlePeriodChange(p)}
                className={`flex-1 py-1.5 rounded-xl text-xs font-bold capitalize border transition-all cursor-pointer ${
                  period === p
                    ? "bg-blue-600 text-white border-blue-600"
                    : "bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                }`}
              >
                {p}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleRunNow}
            disabled={running}
            className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
          >
            {running ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            <span>
              {running ? "Running..." : `Run Auto-Submit (Last ${period})`}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
