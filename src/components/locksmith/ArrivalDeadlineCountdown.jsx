import React, { useState, useEffect } from "react";
import { Clock, AlertCircle } from "lucide-react";
import { arrivalDeadline, slaMinutes } from "@/lib/arrivalSla";

export default function ArrivalDeadlineCountdown({ request }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const deadline = arrivalDeadline(request, now);
  if (deadline == null) return null;
  const expired = deadline - now <= 0;

  const limit = slaMinutes(request);
  const totalSec = Math.max(0, Math.floor((deadline - now) / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  const urgent = request.urgency === "urgent";

  return (
    <div
      className={`flex items-center gap-2 p-3 rounded-xl border text-sm font-medium ${
        expired
          ? "border-destructive bg-destructive/10 text-destructive animate-alert-blink"
          : urgent
          ? "border-warning/40 bg-warning/10 text-warning"
          : "border-border bg-muted/50 text-foreground"
      }`}
    >
      {expired ? <AlertCircle className="w-4 h-4 shrink-0" /> : <Clock className="w-4 h-4 shrink-0" />}
      <span>
        {expired
          ? `Prazo estimado de chegada de ${limit} min ultrapassado`
          : `${urgent ? "Chamado urgente" : "Prazo de chegada"} — ${min}:${sec
              .toString()
              .padStart(2, "0")} restantes (limite ${limit} min)${request.arrival_extra_minutes === 15 ? " · 15 min extras por deslocamento além de 10 km" : ""}`}
      </span>
    </div>
  );
}