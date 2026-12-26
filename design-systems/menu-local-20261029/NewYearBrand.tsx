import React from "react";

const christmasStart = Date.parse("2026-12-10T00:00:00-03:00");
const newYearStart = Date.parse("2026-12-26T00:00:00-03:00");
const greetingStart = Date.parse("2027-01-01T00:00:00-03:00");
const newYearEnd = Date.parse("2027-01-02T00:00:00-03:00");
const greetingKey = "axecloud:new-year-greeting:2027";

export function useSeasonalBrand() {
  const [openedAt] = React.useState(() => Date.now());
  const christmas = openedAt >= christmasStart && openedAt < newYearStart;
  const newYear = openedAt >= newYearStart && openedAt < newYearEnd;
  const [animate, setAnimate] = React.useState(newYear);
  const [greet, setGreet] = React.useState(false);

  React.useEffect(() => {
    if (!newYear) return;
    const timer = window.setTimeout(() => setAnimate(false), 2000);
    return () => window.clearTimeout(timer);
  }, [newYear]);

  React.useEffect(() => {
    if (!newYear || openedAt < greetingStart) return;
    try {
      if (window.localStorage.getItem(greetingKey)) return;
      window.localStorage.setItem(greetingKey, "seen");
    } catch {
      // The greeting can still appear if the browser blocks local storage.
    }
    setGreet(true);
  }, [newYear, openedAt]);

  React.useEffect(() => {
    if (!greet) return;
    const timer = window.setTimeout(() => setGreet(false), 5000);
    return () => window.clearTimeout(timer);
  }, [greet]);

  return { christmas, newYear, animate, greet };
}

export function NewYearFireworks() {
  return (
    <span className="new-year-fireworks" aria-hidden="true">
      <span className="new-year-firework" />
      <span className="new-year-firework" />
    </span>
  );
}

export function NewYearMark() {
  return (
    <span className="new-year-mark" aria-hidden="true">
      <img src="/trident-cropped.png" alt="" loading="eager" decoding="async" />
      <span className="new-year-sparkle">
        <span className="new-year-star" />
        <span className="new-year-spark" />
        <span className="new-year-spark" />
      </span>
    </span>
  );
}
