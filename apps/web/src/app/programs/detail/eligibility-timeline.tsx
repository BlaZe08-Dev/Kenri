"use client";

import { useMemo } from "react";
import type { EligibilityAnswer } from "../../../lib/eligibility-answers";
import { triggerBlobDownload } from "../../../lib/download";
import { eligibilityTimeline, type TimelineChange } from "../../../lib/eligibility-timeline";
import { buildChangeReminderIcs, exportFilename, localToday, upcomingReminderDays } from "../../../lib/program-exports";
import { displayDate } from "../../../lib/programs";
import { useI18n } from "../../locale-provider";
import { useToday } from "../../program-export-buttons";

export function EligibilityTimeline({ program, rulepack, answers, asOf, reviewDue, hypothetical, open, onToggle }: {
  program: { id: string; slug: string; title: string; source?: string };
  rulepack: unknown;
  answers: Record<string, EligibilityAnswer>;
  asOf: string;
  reviewDue: string;
  hypothetical: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const { locale, t } = useI18n();
  const [today, refreshToday] = useToday();
  const changes = useMemo(
    () => (open ? eligibilityTimeline(rulepack, answers, asOf, reviewDue) : null),
    [open, rulepack, answers, asOf, reviewDue],
  );
  const next = changes?.find(({ date }) => date > asOf);
  const describe = ({ from, to }: TimelineChange) =>
    `${t("timeline.before")}: ${t(`timeline.outcome_${from}`)}. ${t("timeline.after")}: ${t(`timeline.outcome_${to}`)}.`;

  function downloadReminder(date: string) {
    // The day may have changed since the last render.
    const reminderDaysBefore = upcomingReminderDays(date, localToday());
    if (reminderDaysBefore.length === 0) {
      refreshToday();
      return;
    }
    triggerBlobDownload(
      exportFilename(program, `check-again-${date}.ics`),
      "text/calendar;charset=utf-8",
      buildChangeReminderIcs(program, date, { t, reminderDaysBefore }),
    );
  }

  return (
    <section className="panel" aria-labelledby="timeline-heading">
      <header className="checker-header">
        <div>
          {hypothetical && <p className="eyebrow">{t("checker.hypothetical_eyebrow")}</p>}
          <h3 id="timeline-heading">{t("timeline.heading")}</h3>
          <p className="muted">{t("timeline.subtitle")}</p>
        </div>
        <button type="button" className="secondary" aria-expanded={open} aria-controls="timeline-body" onClick={onToggle}>
          {open ? t("timeline.hide") : t("timeline.show")}
        </button>
      </header>
      <div id="timeline-body" hidden={!open}>
        {open && !changes && <p className="checker-message" role="alert">{t("timeline.error")}</p>}
        {changes?.length === 0 && <p>{t("timeline.empty")}</p>}
        {changes && changes.length > 0 && (
          <>
            <p className="sr-only">
              {t("timeline.summary_count")}: {changes.length}.
              {next && ` ${t("timeline.next_change")}: ${displayDate(next.date, locale)}. ${describe(next)}`}
            </p>
            <ol className="criteria" aria-labelledby="timeline-heading">
              {changes.map((change) => (
                <li key={change.date}>
                  <strong><time dateTime={change.date}>{displayDate(change.date, locale)}</time></strong>
                  <p>{describe(change)}</p>
                  {(change.cliff || change.afterReview) && (
                    <p>
                      {change.cliff && (
                        <>
                          <span className="tag">{t(`timeline.timing_${change.cliff.timing}`)}</span>{" "}
                          <span className="tag">{t(`timeline.kind_${change.cliff.kind}`)}</span>{" "}
                        </>
                      )}
                      {change.afterReview && <span className="tag">{t("timeline.after_review")}</span>}
                    </p>
                  )}
                  {change.afterReview && (
                    <p className="checker-message">
                      {t("timeline.after_review_note")} {t("timeline.review_due")}: {displayDate(reviewDue, locale)}.
                    </p>
                  )}
                  {!hypothetical && upcomingReminderDays(change.date, today).length > 0 && (
                    <div className="actions">
                      <button
                        type="button"
                        className="secondary"
                        aria-label={`${t("timeline.download")}: ${displayDate(change.date, locale)}`}
                        onClick={() => downloadReminder(change.date)}
                      >
                        {t("timeline.download")}
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ol>
          </>
        )}
        {changes && <p className="muted">{t("timeline.assumption")}</p>}
      </div>
    </section>
  );
}
