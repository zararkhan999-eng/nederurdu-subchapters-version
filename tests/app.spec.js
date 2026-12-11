const { test, expect } = require("@playwright/test");

const STORAGE_KEY = "nederurdu-progress-v4";
const LEGACY_STORAGE_KEY = "nederurdu-progress-v3";
// Only chapters that have completed their authored curriculum cycle belong in
// this shared acceptance gate. Unfinished later content must not dilute it.
const CURRENT_CHAPTER_GATE_IDS = ["a0", "a1"];

async function openCleanApp(page, progress = {}) {
  await page.addInitScript(({ key, value }) => {
    localStorage.setItem(key, JSON.stringify(value));
  }, {
    key: STORAGE_KEY,
    value: {
      completedLessons: [],
      scores: {},
      seenQuestionIds: [],
      missionVariantRuns: {},
      skillAttempts: {},
      skillReviewHistory: {},
      lessonMastery: {},
      skillMastery: {},
      lessonRunProgress: {},
      totalXp: 0,
      practiceDays: [],
      mistakes: [],
      schemaVersion: 4,
      speechProfileVersion: 2,
      settings: {
        soundEffects: true,
        pronunciation: true,
        beginnerMode: true,
        largeText: false,
        slowAudio: true,
        extraUrduHelp: true
      },
      selectedChapterId: "a0",
      lastLessonId: "a0-letters-1",
      ...progress
    }
  });
  await page.goto("/");
}

async function openFreshApp(page) {
  await page.addInitScript(({ current, legacy }) => {
    localStorage.removeItem(current);
    localStorage.removeItem(legacy);
  }, { current: STORAGE_KEY, legacy: LEGACY_STORAGE_KEY });
  await page.goto("/");
}

// Screen changes briefly keep an animated snapshot of the previous screen, and
// panels slide in. Geometry checks must wait until finite animations finish.
async function settle(page) {
  await page.waitForFunction(() => (
    !document.querySelector(".od-route-snapshot, .od-route-ribbon")
    && document.getAnimations().every((animation) => {
      // Scenery loops and slow ambient motion never "settle"; only wait for
      // short transitions such as screen changes and sliding panels.
      const timing = animation.effect?.getComputedTiming?.() || {};
      if (animation.effect?.target?.closest?.(".nu-cat")) return true; // Pim's idle moves
      return animation.playState !== "running" || !(timing.endTime <= 2000);
    })
  ));
}

async function setLessonSkillStatus(page, lessonIds, status = "introduced") {
  await page.evaluate(({ ids, nextStatus }) => {
    const lessons = window.NEDERURDU_COURSE.lessons.filter((lesson) => ids.includes(lesson.id));
    const saved = JSON.parse(localStorage.getItem("nederurdu-progress-v4") || "{}");
    const skillMastery = { ...(saved.skillMastery || {}) };
    for (const lesson of lessons) {
      for (const skillId of lesson.skillIds || []) {
        skillMastery[skillId] = { status: nextStatus, lessonId: lesson.id };
      }
    }
    saveProgress({ ...saved, skillMastery });
  }, { ids: lessonIds, nextStatus: status });
}

// Missions open with an unscored role-play warm-up (roadmap 2.3); finish it
// to reach the first Use task.
async function completeMissionRolePlay(page) {
  await expect(page.locator(".role-play-question")).toBeVisible();
  await page.evaluate(() => {
    for (const turn of getActiveQuestion().turns.filter((item) => item.speaker === "you")) {
      chooseRolePlayReply(turn.answer);
    }
    continueInfoStep();
  });
}

async function makeMissionReady(page, missionId) {
  await page.evaluate((id) => {
    const mission = window.NEDERURDU_COURSE.missions.find((item) => item.id === id);
    const saved = JSON.parse(localStorage.getItem("nederurdu-progress-v4") || "{}");
    const skillMastery = { ...(saved.skillMastery || {}) };
    const lessonMastery = { ...(saved.lessonMastery || {}) };
    for (const skillId of mission.prerequisites.skillIds) {
      skillMastery[skillId] = { status: "practiced", lessonId: mission.id };
    }
    for (const prerequisiteMissionId of mission.prerequisiteMissionIds || []) {
      lessonMastery[prerequisiteMissionId] = { status: "practiced", lessonId: prerequisiteMissionId };
    }
    saveProgress({ ...saved, skillMastery, lessonMastery });
  }, missionId);
}

test("effects regression: enhanced effects remain responsive beyond twelve seconds", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium", "Run this long-duration effects check once in desktop Chromium.");
  test.setTimeout(45_000);

  const runtimeErrors = [];
  page.on("pageerror", (error) => runtimeErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") runtimeErrors.push(message.text());
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    window.NEDERURDU_EFFECTS_PROFILE = "enhanced";
  });
  await openCleanApp(page);
  await page.evaluate(() => finishLaunch());
  await expect(page.locator(".launch-screen")).toHaveCount(0, { timeout: 3_000 });

  const startedAt = Date.now();
  for (let index = 0; index < 24; index += 1) {
    await page.mouse.move(80 + ((index * 53) % 1280), 70 + ((index * 37) % 760));
    if (index % 6 === 0) await page.mouse.wheel(0, index % 12 === 0 ? 180 : -180);
    await page.waitForTimeout(70);
  }
  await page.waitForTimeout(Math.max(0, 12_500 - (Date.now() - startedAt)));

  await page.locator('[data-action="settings"]').click({ timeout: 3_000 });
  await expect(page.locator(".settings-panel")).toBeVisible({ timeout: 3_000 });
  await page.locator('.bottom-nav [data-action="home"]').click({ timeout: 3_000 });
  await expect(page.locator(".learn-screen")).toBeVisible({ timeout: 3_000 });
  await page.locator('[data-action="preview"]:visible').first().click({ timeout: 3_000 });
  await expect(page.locator(".learning-preview")).toBeVisible({ timeout: 3_000 });
  await page.locator('.learning-preview [data-action="start"]').click({ timeout: 3_000 });
  await expect(page.locator(".quiz-screen")).toBeVisible({ timeout: 3_000 });

  const heartbeat = await page.evaluate(() => new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve({
      profile: document.documentElement.dataset.effects,
      screen: document.body.dataset.screen,
      spotlights: document.querySelectorAll(".surface-spotlight").length
    })));
  }));
  await page.waitForTimeout(1_100);

  expect(Date.now() - startedAt).toBeGreaterThanOrEqual(12_000);
  expect(heartbeat).toEqual({ profile: "enhanced", screen: "lesson", spotlights: 0 });
  await expect(page.locator(".atmosphere-pulse")).toHaveCount(0);
  expect(runtimeErrors).toEqual([]);
});

test("effects regression: fixed controls stay pixel-contained across responsive widths", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium", "Run this deterministic viewport matrix once in desktop Chromium.");
  test.setTimeout(90_000);

  const viewports = [
    { width: 320, height: 568 },
    { width: 360, height: 800 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1024, height: 768 },
    { width: 1440, height: 900 }
  ];

  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await openCleanApp(page);
    await page.evaluate(() => finishLaunch());
    await expect(page.locator(".launch-screen")).toHaveCount(0, { timeout: 3_000 });

    const homeGeometry = await page.evaluate(() => {
      const rect = (selector) => {
        const element = document.querySelector(selector);
        if (!element) return null;
        const bounds = element.getBoundingClientRect();
        return { left: bounds.left, top: bounds.top, right: bounds.right, bottom: bounds.bottom, width: bounds.width, height: bounds.height };
      };
      const overlaps = (first, second) => Boolean(
        first && second
        && first.left < second.right
        && first.right > second.left
        && first.top < second.bottom
        && first.bottom > second.top
      );
      const navBounds = rect(".bottom-nav");
      const actionBounds = rect(".today-action");
      const horizontalFailures = [".progress-header", ".today-panel", ".chapter-switcher-wrap", ".unit-card", ".bottom-nav"].flatMap((selector) => (
        [...document.querySelectorAll(selector)].flatMap((element) => {
          const bounds = element.getBoundingClientRect();
          return bounds.left < -1 || bounds.right > innerWidth + 1 ? [{ selector, left: bounds.left, right: bounds.right }] : [];
        })
      ));
      const navButtonsBlocked = [...document.querySelectorAll(".bottom-nav [data-action]")].flatMap((element) => {
        const bounds = element.getBoundingClientRect();
        const topHit = document.elementsFromPoint(bounds.left + (bounds.width / 2), bounds.top + (bounds.height / 2))
          .find((candidate) => getComputedStyle(candidate).pointerEvents !== "none");
        return topHit && (element.contains(topHit) || topHit.contains(element)) ? [] : [element.dataset.action];
      });
      return {
        profile: document.documentElement.dataset.effects,
        documentOverflow: document.documentElement.scrollWidth - innerWidth,
        navBounds,
        navOpaque: getComputedStyle(document.querySelector(".bottom-nav")).backgroundColor !== "rgba(0, 0, 0, 0)",
        actionOverlapsDock: overlaps(actionBounds, navBounds),
        horizontalFailures,
        navButtonsBlocked
      };
    });

    expect(homeGeometry.documentOverflow, `${viewport.width}px home overflow`).toBeLessThanOrEqual(1);
    expect(homeGeometry.navBounds.left, `${viewport.width}px dock left`).toBeGreaterThanOrEqual(-1);
    expect(homeGeometry.navBounds.right, `${viewport.width}px dock right`).toBeLessThanOrEqual(viewport.width + 1);
    expect(homeGeometry.navBounds.bottom, `${viewport.width}px dock bottom`).toBeLessThanOrEqual(viewport.height + 1);
    expect(viewport.height - homeGeometry.navBounds.bottom, `${viewport.width}px dock floating gap`).toBeGreaterThanOrEqual(0);
    expect(viewport.height - homeGeometry.navBounds.bottom, `${viewport.width}px dock floating gap`).toBeLessThanOrEqual(24);
    expect(homeGeometry.navOpaque, `${viewport.width}px opaque dock`).toBe(true);
    expect(homeGeometry.actionOverlapsDock, `${viewport.width}px home action versus dock`).toBe(false);
    expect(homeGeometry.horizontalFailures, `${viewport.width}px home bounds`).toEqual([]);
    expect(homeGeometry.navButtonsBlocked, `${viewport.width}px dock hit testing`).toEqual([]);

    await page.evaluate(() => showLessonPreview("a0-letters-1"));
    await expect(page.locator(".learning-preview")).toBeVisible();
    await settle(page);
    const previewGeometry = await page.evaluate(() => {
      const selectors = [".progress-header", ".learning-preview", ".learning-preview-hero", ".quiz-close", ".bottom-nav"];
      const failures = selectors.flatMap((selector) => [...document.querySelectorAll(selector)].flatMap((element) => {
        const bounds = element.getBoundingClientRect();
        return bounds.left < -1 || bounds.right > innerWidth + 1 ? [{ selector, left: bounds.left, right: bounds.right }] : [];
      }));
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        failures,
        spotlights: document.querySelectorAll(".surface-spotlight").length
      };
    });
    expect(previewGeometry.overflow, `${viewport.width}px preview overflow`).toBeLessThanOrEqual(1);
    expect(previewGeometry.failures, `${viewport.width}px preview bounds`).toEqual([]);
    expect(previewGeometry.spotlights, `${viewport.width}px preview spotlights`).toBe(0);

    await page.locator('.learning-preview [data-action="start"]').click();
    await expect(page.locator(".quiz-screen")).toBeVisible();
    await settle(page);
    const lessonGeometry = await page.evaluate(() => {
      const topbar = document.querySelector(".quiz-topbar").getBoundingClientRect();
      const close = document.querySelector(".quiz-close").getBoundingClientRect();
      const progress = document.querySelector(".quiz-progress-shell").getBoundingClientRect();
      const action = document.querySelector(".quiz-action-bar").getBoundingClientRect();
      const overlaps = close.left < progress.right
        && close.right > progress.left
        && close.top < progress.bottom
        && close.bottom > progress.top;
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        topbar: { left: topbar.left, top: topbar.top, right: topbar.right },
        action: { left: action.left, right: action.right, bottom: action.bottom },
        closeOverlapsProgress: overlaps,
        actionCenterHit: (() => {
          const button = document.querySelector(".quiz-action-bar [data-action]");
          const bounds = button.getBoundingClientRect();
          const topHit = document.elementsFromPoint(bounds.left + (bounds.width / 2), bounds.top + (bounds.height / 2))
            .find((candidate) => getComputedStyle(candidate).pointerEvents !== "none");
          return Boolean(topHit && (button.contains(topHit) || topHit.contains(button)));
        })()
      };
    });
    expect(lessonGeometry.overflow, `${viewport.width}px lesson overflow`).toBeLessThanOrEqual(1);
    expect(lessonGeometry.topbar.left, `${viewport.width}px lesson topbar left`).toBeGreaterThanOrEqual(-1);
    expect(lessonGeometry.topbar.top, `${viewport.width}px lesson topbar top`).toBeGreaterThanOrEqual(-1);
    expect(lessonGeometry.topbar.right, `${viewport.width}px lesson topbar right`).toBeLessThanOrEqual(viewport.width + 1);
    expect(lessonGeometry.action.left, `${viewport.width}px lesson action left`).toBeGreaterThanOrEqual(-1);
    expect(lessonGeometry.action.right, `${viewport.width}px lesson action right`).toBeLessThanOrEqual(viewport.width + 1);
    expect(lessonGeometry.action.bottom, `${viewport.width}px lesson action bottom`).toBeLessThanOrEqual(viewport.height + 1);
    expect(viewport.height - lessonGeometry.action.bottom, `${viewport.width}px lesson action floating gap`).toBeGreaterThanOrEqual(0);
    expect(viewport.height - lessonGeometry.action.bottom, `${viewport.width}px lesson action floating gap`).toBeLessThanOrEqual(12);
    expect(lessonGeometry.closeOverlapsProgress, `${viewport.width}px close versus progress`).toBe(false);
    expect(lessonGeometry.actionCenterHit, `${viewport.width}px lesson action hit testing`).toBe(true);
  }
});

test("the lite signature launch is visible, finite, and interactive", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile-chromium", "The lite profile is the phone and Android WebView contract.");

  // The launch screen removes itself within ~1.7 s, which a slow page load can
  // outlast, so measure it on DOMContentLoaded (the stylesheets are applied by then).
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const selectors = [
        ".launch-screen strong",
        ".launch-screen small"
      ];
      const hidden = selectors.flatMap((selector) => {
        const element = document.querySelector(selector);
        const bounds = element?.getBoundingClientRect();
        const style = element ? getComputedStyle(element) : null;
        return !element
          || !bounds?.width
          || !bounds?.height
          || style.visibility === "hidden"
          ? [selector]
          : [];
      });
      window.__launchContract = {
        hidden,
        heavyLaunchLayers: [...document.querySelectorAll(".launch-orbit,.launch-beam,.launch-particle")]
          .filter((element) => getComputedStyle(element).display !== "none").length
      };
    });
  });
  await openCleanApp(page);
  await expect(page.locator("html")).toHaveAttribute("data-effects", "lite");

  const launchContract = await page.evaluate(() => window.__launchContract);

  expect(launchContract).toEqual({
    hidden: [],
    heavyLaunchLayers: 0
  });

  await page.evaluate(() => finishLaunch());
  await expect(page.locator(".launch-screen")).toHaveCount(0, { timeout: 3_000 });
  await page.locator('[data-action="settings"]').click();
  await expect(page.locator(".settings-panel")).toBeVisible();
});

test("effects regression: reduced motion reaches a complete, static UI", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openCleanApp(page);

  await expect(page.locator("html")).toHaveAttribute("data-effects", "reduced");
  await expect(page.locator("body")).not.toHaveClass(/launching/);
  await expect(page.locator(".launch-screen")).toHaveCount(0, { timeout: 3_000 });
  await expect(page.locator(".learn-screen")).toBeVisible();

  const reducedContract = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - innerWidth,
    activeInfiniteAnimations: document.getAnimations().filter((animation) => (
      animation.effect?.getTiming?.().iterations === Infinity
      && ["running", "pending"].includes(animation.playState)
    )).length
  }));

  expect(reducedContract.overflow).toBeLessThanOrEqual(1);
  expect(reducedContract.activeInfiniteAnimations).toBe(0);
  await page.locator('.bottom-nav [data-action="practice"]').click();
  await expect(page.locator(".practice-screen")).toBeVisible();
});

test("launch screen hands off cleanly to the app", async ({ page }) => {
  // The launch screen removes itself within ~1.7 s, so record it on DOMContentLoaded.
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      window.__launch = {
        title: document.querySelector(".launch-screen strong")?.textContent || "",
        tagline: document.querySelector(".launch-screen small")?.textContent || ""
      };
    });
  });
  await openCleanApp(page);

  const launch = await page.evaluate(() => window.__launch);
  expect(launch.title).toContain("NederUrdu");
  expect(launch.tagline).toMatch(/[\u0600-\u06ff]/);

  await page.evaluate(() => finishLaunch());
  await expect(page.locator("body")).not.toHaveClass(/launching/);
  await expect(page.locator(".learn-screen")).toBeVisible();
  await expect(page.locator(".bottom-nav")).toBeVisible();
});

test("fresh first launch opens today and every chapter stays reachable", async ({ page }) => {
  await openFreshApp(page);

  await expect(page.locator(".learn-screen")).toBeVisible();
  await expect(page.locator(".guided-start-screen")).toHaveCount(0);
  await expect(page.locator(".bottom-nav .nav-button")).toHaveCount(4);
  await page.locator('.bottom-nav [data-action="journey"]').click();
  await expect(page.locator(".chapter-chip")).toHaveCount(3);
  await page.locator('.bottom-nav [data-action="home"]').click();
  await page.locator(".today-action").click();
  await expect(page.locator(".learning-preview")).toBeVisible();
  await page.locator('.learning-preview [data-action="start"]').click();
  await expect(page.locator(".quiz-screen")).toBeVisible();
  await expect(page.locator(".learning-phase-header")).toBeVisible();
});

test("the cached course and lesson preview remain available offline", async ({ page, context }) => {
  test.setTimeout(120_000);
  const runtimeErrors = [];
  page.on("pageerror", (error) => runtimeErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") runtimeErrors.push(message.text());
  });
  await openCleanApp(page);
  const cacheState = await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) => {
        navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true });
      });
    }
    const cacheNames = await caches.keys();
    const courseResponse = await caches.match(new URL("course-data.js", location.href));
    const appResponse = await caches.match(new URL("app.js", location.href));
    return {
      controlled: Boolean(navigator.serviceWorker.controller),
      cacheNames,
      courseCached: Boolean(courseResponse),
      appCached: Boolean(appResponse)
    };
  });

  expect(cacheState.controlled).toBe(true);
  expect(cacheState.cacheNames.some((name) => name.startsWith("nederurdu-"))).toBe(true);
  expect(cacheState.courseCached).toBe(true);
  expect(cacheState.appCached).toBe(true);

  await context.setOffline(true);
  try {
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.evaluate(() => finishLaunch());
    await expect(page.locator("#app")).toBeVisible();
    await expect(page.locator(".bottom-nav .nav-button")).toHaveCount(4);
    expect(await page.evaluate(() => window.NEDERURDU_COURSE?.schemaVersion)).toBe(4);
    await page.evaluate(() => {
      const lesson = window.NEDERURDU_COURSE.lessons.find((candidate) => {
        const firstRun = candidate.learning?.runs?.[0];
        if (!firstRun) return false;
        return Boolean(buildLearningFirstSession(candidate, firstRun)[0]?.visualId);
      });
      if (!lesson) throw new Error("No lesson starts with an offline teaching visual.");
      showLessonPreview(lesson.id);
    });
    expect(runtimeErrors).toEqual([]);
    await expect(page.locator(".learning-preview")).toBeVisible();
    await expect(page.locator(".learning-preview-goal")).not.toHaveText("");
    await page.locator('.learning-preview [data-action="start"]').click();
    await expect(page.locator(".learning-teaching-card")).toBeVisible();
    const teachingImage = page.locator(".learning-teaching-card img").first();
    await expect(teachingImage).toBeVisible();
    await expect.poll(async () => teachingImage.evaluate((image) => (
      image.complete ? image.naturalWidth : 0
    ))).toBeGreaterThan(0);
    await expect(page.locator(".learning-phase-track .learning-phase-step")).toHaveCount(6);
    const teachingProgressBefore = await page.evaluate(() => ({
      index: activeQuestionIndex,
      step: teachingStep,
      stepCount: getTeachingStepCount(getActiveQuestion())
    }));
    await page.locator('[data-action="continue-info"]').click();
    const teachingProgressAfter = await page.evaluate(() => ({
      index: activeQuestionIndex,
      step: teachingStep
    }));
    if (teachingProgressBefore.step < teachingProgressBefore.stepCount - 1) {
      expect(teachingProgressAfter).toEqual({
        index: teachingProgressBefore.index,
        step: teachingProgressBefore.step + 1
      });
    } else {
      expect(teachingProgressAfter.index).toBeGreaterThan(teachingProgressBefore.index);
    }
    await expect(page.locator(".quiz-screen")).toBeVisible();
    expect(runtimeErrors).toEqual([]);
  } finally {
    await context.setOffline(false);
  }
});

test("v3 progress migrates once to v4 without deleting the recovery record", async ({ page }) => {
  const evidencedLegacyQuestionId = "a0-greetings-courtesy-meaning-02";
  const legacy = {
    completedLessons: ["a0-greetings-courtesy"],
    scores: { "a0-greetings-courtesy": 75 },
    seenQuestionIds: [evidencedLegacyQuestionId],
    totalXp: 125,
    practiceDays: ["2026-07-28"],
    mistakes: [{
      lessonId: "a0-greetings-courtesy",
      questionId: evidencedLegacyQuestionId,
      prompt: "hallo",
      answer: "سلام"
    }],
    missionVariantRuns: { "a0-mission-home-start": 2 },
    settings: {
      soundEffects: false,
      pronunciation: true,
      beginnerMode: true,
      largeText: true,
      slowAudio: true,
      extraUrduHelp: true
    },
    speechProfileVersion: 2,
    selectedChapterId: "a0",
    lastLessonId: "a0-greetings-courtesy"
  };
  await page.goto("/");
  await page.evaluate(({ current, old, value }) => {
    localStorage.removeItem(current);
    localStorage.setItem(old, JSON.stringify(value));
  }, { current: STORAGE_KEY, old: LEGACY_STORAGE_KEY, value: legacy });
  await page.reload();

  const stored = await page.evaluate(({ current, old }) => ({
    current: JSON.parse(localStorage.getItem(current)),
    legacy: JSON.parse(localStorage.getItem(old)),
    evidence: (() => {
      const saved = JSON.parse(localStorage.getItem(current));
      const lesson = window.NEDERURDU_COURSE.lessons.find((item) => item.id === "a0-greetings-courtesy");
      const retiredQuestion = (lesson.legacyQuestions || []).find((question) => (
        (question.legacyId || question.id) === "a0-greetings-courtesy-meaning-02"
      ));
      const evidencedSkillId = retiredQuestion.skillIds[0];
      const unevidencedSkillId = lesson.skillIds.find((skillId) => skillId !== evidencedSkillId);
      return {
        legacyId: retiredQuestion.legacyId || retiredQuestion.id,
        evidencedSkillStatus: saved.skillMastery?.[evidencedSkillId]?.status,
        unevidencedSkillStatus: saved.skillMastery?.[unevidencedSkillId]?.status
      };
    })()
  }), { current: STORAGE_KEY, old: LEGACY_STORAGE_KEY });

  expect(stored.current.schemaVersion).toBe(4);
  expect(stored.current.migratedFrom).toBe(LEGACY_STORAGE_KEY);
  expect(stored.current.totalXp).toBe(legacy.totalXp);
  expect(stored.current.practiceDays).toEqual(legacy.practiceDays);
  expect(stored.current.mistakes).toEqual(legacy.mistakes);
  expect(stored.current.missionVariantRuns).toEqual(legacy.missionVariantRuns);
  expect(stored.current.settings.largeText).toBe(true);
  expect(stored.current.lessonMastery["a0-greetings-courtesy"].status).toBe("practiced");
  expect(stored.evidence.legacyId).toBe(evidencedLegacyQuestionId);
  expect(stored.evidence.evidencedSkillStatus).toBe("practiced");
  expect(stored.evidence.unevidencedSkillStatus).toBeUndefined();
  expect(stored.legacy).toEqual(legacy);

  const beforeReload = await page.evaluate(({ current, old }) => {
    const legacyRecord = JSON.parse(localStorage.getItem(old));
    localStorage.setItem(old, JSON.stringify({ ...legacyRecord, totalXp: 9999 }));
    return localStorage.getItem(current);
  }, { current: STORAGE_KEY, old: LEGACY_STORAGE_KEY });
  await page.reload();
  const afterReload = await page.evaluate((current) => localStorage.getItem(current), STORAGE_KEY);
  expect(afterReload).toBe(beforeReload);
});

test("home loads and every chapter remains available", async ({ page }) => {
  const runtimeErrors = [];
  page.on("pageerror", (error) => runtimeErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") runtimeErrors.push(message.text());
  });
  await openCleanApp(page);

  await expect(page).toHaveTitle(/NederUrdu/i);
  await expect(page.locator("#app")).toBeVisible();
  await expect(page.locator("body")).not.toContainText(/(?:uncaught|syntaxerror|referenceerror|application error)/i);
  await expect(page.locator(".bottom-nav .nav-button")).toHaveCount(4);
  await expect(page.locator(".today-action")).toBeEnabled();
  await expect(page.locator("body")).not.toContainText(/(?:XP|streak|heart|trophy|انعام)/i);
  await expect(page.locator("body")).not.toContainText(/\b(?:practice|lesson|chapter|progress|settings|home|today|mistake|review|next|continue|check)\b/i);
  await page.locator('.bottom-nav [data-action="journey"]').click();
  await expect(page.locator(".chapter-chip")).toHaveCount(3);
  expect(runtimeErrors).toEqual([]);
});

test("every lesson preview stays browseable while missions require practiced skills to start", async ({ page }) => {
  await openCleanApp(page);
  const availability = await page.evaluate(() => {
    const lockedLessonIds = window.NEDERURDU_COURSE.chapters.flatMap((chapter) => (
      chapter.lessons
        .map((lesson, index) => ({ lesson, index }))
        .filter(({ index }) => !isLessonUnlocked(index))
        .map(({ lesson }) => lesson.id)
    ));
    const mission = window.NEDERURDU_COURSE.missions.find((candidate) => (
      candidate.prerequisites?.skillIds?.length
    ));
    showLessonPreview(mission.id);
    return { lockedLessonIds, missionId: mission.id };
  });

  expect(availability.lockedLessonIds).toEqual([]);
  await expect(page.locator(".learning-preview.mission-preview")).toBeVisible();
  await expect(page.locator(".prerequisite-guidance.needs-preparation")).toBeVisible();
  await expect(page.locator('.learning-preview [data-action="start"]')).toBeDisabled();

  await page.evaluate((missionId) => startLesson(missionId), availability.missionId);
  await expect(page.locator(".learning-preview.mission-preview")).toBeVisible();

  await makeMissionReady(page, availability.missionId);
  await page.evaluate((missionId) => showLessonPreview(missionId), availability.missionId);
  await expect(page.locator('.learning-preview [data-action="start"]')).toBeEnabled();
  await page.locator('.learning-preview [data-action="start"]').click();
  await expect(page.locator(".quiz-screen")).toBeVisible();
});

test("lesson preview explains the outcome, prerequisites, and learning phases", async ({ page }) => {
  await openCleanApp(page);

  const previewContract = await page.evaluate(() => {
    const lessons = window.NEDERURDU_COURSE.lessons;
    const lesson = lessons.find((candidate) => (
      candidate.learning?.runs?.length > 1
      && candidate.prerequisites?.skillIds?.length
    )) || lessons.find((candidate) => candidate.learning?.runs?.length > 1) || lessons[0];
    return {
      lessonId: lesson.id,
      lessonOutcome: lesson.outcomeUrdu,
      runOutcome: lesson.learning.runs[0].outcomeUrdu
    };
  });
  await page.evaluate((id) => showLessonPreview(id), previewContract.lessonId);

  await expect(page.locator(".learning-preview")).toBeVisible();
  await expect(page.locator(".learning-preview-goal")).toContainText("اس سبق کے بعد آپ");
  await expect(page.locator(".learning-preview-goal")).toContainText(previewContract.runOutcome);
  if (previewContract.runOutcome !== previewContract.lessonOutcome) {
    await expect(page.locator(".learning-preview-goal")).not.toContainText(previewContract.lessonOutcome);
  }
  await expect(page.locator(".learning-preview-phases .learning-phase-chip")).toHaveCount(6);
  await expect(page.locator(".learning-preview-meta")).not.toContainText(/سوال|questions?/i);
  await expect(page.locator(".prerequisite-guidance")).toBeVisible();
  await expect(page.locator('.learning-preview [data-action="start"]')).toBeVisible();
});

test("a later run previews its prior-run requirement and refreshes it before use", async ({ page }) => {
  await openCleanApp(page);

  const candidate = await page.evaluate(() => {
    for (const lesson of window.NEDERURDU_COURSE.lessons) {
      const runs = getLearningRuns(lesson);
      for (let index = 1; index < runs.length; index += 1) {
        const run = runs[index];
        const reviewConceptId = (run.reviewConceptIds || []).find((conceptId) => {
          const concept = courseConcepts.get(conceptId);
          return getConceptSkillIds(concept, run).some((skillId) => (
            (run.prerequisiteSkillIds || []).indexOf(skillId) >= 0
            && (run.prerequisiteSkillIds || []).indexOf(skillId) < 5
          ));
        });
        if (!reviewConceptId) continue;
        const concept = courseConcepts.get(reviewConceptId);
        const skillId = getConceptSkillIds(concept, run)
          .find((id) => run.prerequisiteSkillIds.includes(id));
        const saved = JSON.parse(localStorage.getItem("nederurdu-progress-v4") || "{}");
        saveProgress({
          ...saved,
          lessonRunProgress: {
            ...(saved.lessonRunProgress || {}),
            [lesson.id]: {
              completedRunIds: runs.slice(0, index).map((item) => item.id),
              secureRunIds: []
            }
          },
          skillMastery: {
            ...(saved.skillMastery || {}),
            [skillId]: { status: "introduced", lessonId: lesson.id }
          }
        });
        showLessonPreview(lesson.id);
        return {
          lessonId: lesson.id,
          runId: run.id,
          conceptId: concept.id,
          skillId,
          dutch: concept.dutch
        };
      }
    }
    return null;
  });

  expect(candidate).not.toBeNull();
  await expect(page.locator(".prerequisite-guidance.needs-preparation")).toBeVisible();
  await expect(page.locator(".prerequisite-skill-list")).toContainText(candidate.dutch);

  await page.locator('.learning-preview [data-action="start"]').click();
  const ordering = await page.evaluate(({ runId, conceptId, skillId }) => {
    const refreshIndex = sessionQuestions.findIndex((question) => (
      question.teachingMode === "refresh"
      && getQuestionConceptIds(question).includes(conceptId)
    ));
    const firstUseIndex = sessionQuestions.findIndex((question) => (
      !isInfoQuestion(question)
      && getQuestionSkillIds(question).includes(skillId)
    ));
    return {
      activeRunId: activeLearningRun?.id,
      refreshIndex,
      firstUseIndex
    };
  }, candidate);

  expect(ordering.activeRunId).toBe(candidate.runId);
  expect(ordering.refreshIndex).toBeGreaterThanOrEqual(0);
  expect(ordering.firstUseIndex).toBeGreaterThan(ordering.refreshIndex);
});

test("a lesson run shows the current learning phase and the full phase path", async ({ page }) => {
  await openCleanApp(page);
  const lessonId = await page.evaluate(() => window.NEDERURDU_COURSE.lessons[0].id);
  await page.evaluate((id) => showLessonPreview(id), lessonId);
  await page.locator('.learning-preview [data-action="start"]').click();

  await expect(page.locator(".quiz-screen")).toBeVisible();
  await expect(page.locator(".learning-phase-header")).toBeVisible();
  await expect(page.locator(".learning-phase-step")).toHaveCount(6);
  await expect(page.locator(".learning-phase-step.active")).toHaveCount(1);
  await expect(page.locator(".learning-teaching-card")).toBeVisible();
});

test("A0 A1 and A2 concept teaching reveals one meaningful stage at a time", async ({ page }) => {
  await openCleanApp(page);

  for (const chapterId of ["a0", "a1", "a2"]) {
    const candidate = await page.evaluate((level) => {
      const lessons = window.NEDERURDU_COURSE.lessons.filter((lesson) => lesson.id.startsWith(`${level}-`));
      for (const lesson of lessons) {
        startLesson(lesson.id);
        const index = sessionQuestions.findIndex((question) => (
          question.type === "concept-teach"
          && question.teachingMode !== "refresh"
          && getTeachingStepCount(question) === 2
        ));
        if (index < 0) continue;
        activeQuestionIndex = index;
        teachingStep = 0;
        render();
        const question = getActiveQuestion();
        return {
          lessonId: lesson.id,
          dutch: question.concept?.dutch || question.dutch || question.prompt
        };
      }
      throw new Error(`No two-stage concept teaching card found for ${level}.`);
    }, chapterId);

    await expect(page.locator(".concept-teaching-card.teaching-stage-meet .teaching-core"), candidate.lessonId).toBeVisible();
    await expect(page.locator(".concept-teaching-card .teaching-use-panel")).toHaveCount(0);
    await expect(page.locator(".concept-teaching-card .teaching-step-progress")).toContainText("1/2");

    await page.locator('[data-action="continue-info"]').click();
    await expect(page.locator(".concept-teaching-card.teaching-stage-use .teaching-use-panel")).toBeVisible();
    await expect(page.locator(".concept-teaching-card .teaching-core")).toHaveCount(0);
    await expect(page.locator(".concept-teaching-card .teaching-step-progress")).toContainText("2/2");
    await expect(page.locator('[data-action="teaching-back"]')).toBeVisible();

    const handled = await page.evaluate(() => window.handleNederUrduBack());
    expect(handled, `${candidate.lessonId} internal Back`).toBe(true);
    await expect(page.locator(".concept-teaching-card.teaching-stage-meet .teaching-core")).toBeVisible();

    await page.locator('[data-action="open-lesson-detail"][data-detail-kind="notes"]').click();
    await expect(page.locator('.lesson-detail-layer[data-detail-kind="notes"]')).toBeVisible();
    await expect(page.locator(".lesson-detail-sheet")).toContainText(candidate.dutch);
    expect(await page.evaluate(() => window.handleNederUrduBack())).toBe(true);
    await expect(page.locator(".lesson-detail-layer")).toHaveCount(0);
  }
});

test("A0 A1 and A2 pattern teaching separates the model from the rule", async ({ page }) => {
  await openCleanApp(page);

  for (const chapterId of ["a0", "a1", "a2"]) {
    const lessonId = await page.evaluate((level) => {
      const lessons = window.NEDERURDU_COURSE.lessons.filter((lesson) => lesson.id.startsWith(`${level}-`));
      for (const lesson of lessons) {
        startLesson(lesson.id);
        const index = sessionQuestions.findIndex((question) => (
          question.type === "pattern-teach" && getTeachingStepCount(question) === 2
        ));
        if (index < 0) continue;
        activeQuestionIndex = index;
        teachingStep = 0;
        render();
        return lesson.id;
      }
      throw new Error(`No two-stage pattern teaching card found for ${level}.`);
    }, chapterId);

    await expect(page.locator(".pattern-teaching-card.teaching-stage-model .pattern-model-panel"), lessonId).toBeVisible();
    await expect(page.locator(".pattern-teaching-card .pattern-rule-panel")).toHaveCount(0);
    await page.locator('[data-action="continue-info"]').click();
    await expect(page.locator(".pattern-teaching-card.teaching-stage-rule .pattern-rule-panel")).toBeVisible();
    await expect(page.locator(".pattern-teaching-card .pattern-model-panel")).toHaveCount(0);
    await expect(page.locator(".pattern-teaching-card .teaching-step-progress")).toContainText("2/2");

    const detailTrigger = page.locator('.pattern-teaching-card [data-detail-kind="pattern"]');
    if (await detailTrigger.count()) {
      await detailTrigger.click();
      await expect(page.locator('.lesson-detail-layer[data-detail-kind="pattern"]')).toBeVisible();
      await expect(page.locator(".lesson-detail-section").first()).toBeVisible();
      await page.locator(".lesson-detail-close").click();
    }
    await page.locator('[data-action="teaching-back"]').click();
    await expect(page.locator(".pattern-teaching-card.teaching-stage-model .pattern-model-panel")).toBeVisible();
  }
});

test("task demonstrations become one-time coachmarks and guided help stays on demand", async ({ page }) => {
  await openCleanApp(page);

  const audit = await page.evaluate(() => ["a0", "a1", "a2"].map((level) => {
    let coachmarkedRuns = 0;
    const failures = [];
    for (const lesson of window.NEDERURDU_COURSE.lessons.filter((item) => item.id.startsWith(`${level}-`))) {
      for (const run of getLearningRuns(lesson)) {
        const questions = buildLearningFirstSession(lesson, run);
        if (questions.some((question) => question.type === "uitleg" && question.taskDemonstration)) {
          failures.push(`${lesson.id}/${run.id}:task-demo-remained`);
        }
        if (questions.some((question) => question.contextCoachmark)) coachmarkedRuns += 1;
      }
    }
    return { level, coachmarkedRuns, failures };
  }));

  for (const result of audit) {
    expect(result.failures, result.level).toEqual([]);
    expect(result.coachmarkedRuns, result.level).toBeGreaterThan(0);
  }

  await page.evaluate(() => {
    for (const lesson of window.NEDERURDU_COURSE.lessons) {
      startLesson(lesson.id);
      const index = sessionQuestions.findIndex((question) => question.contextCoachmark && question.hint);
      if (index < 0) continue;
      activeQuestionIndex = index;
      coachmarkDismissed = false;
      hintOpen = false;
      render();
      return;
    }
    throw new Error("No coachmarked exercise with on-demand help found.");
  });

  await expect(page.locator(".question-coachmark")).toBeVisible();
  await expect(page.locator(".guided-support")).toHaveCount(0);
  await page.locator('[data-action="dismiss-coachmark"]').click();
  await expect(page.locator(".question-coachmark")).toHaveCount(0);
  await page.locator('[data-action="hint"]').click();
  await expect(page.locator("#question-help-panel")).toBeVisible();
  expect(await page.evaluate(() => window.handleNederUrduBack())).toBe(true);
  await expect(page.locator("#question-help-panel")).toHaveCount(0);
});

test("lesson detail drawers preserve the internal phone scroll position and return focus", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openCleanApp(page, { selectedChapterId: "a1" });

  const beforeOpen = await page.evaluate(() => {
    finishLaunch();
    startLesson("a1-weather-clothes");
    activeQuestionIndex = Math.min(10, sessionQuestions.length - 1);
    render();
    const content = document.querySelector(".quiz-content");
    const notes = document.querySelector('[data-action="open-lesson-detail"][data-detail-kind="notes"]');
    if (!content || !notes) throw new Error("The lesson scroller or Notes control was not rendered.");
    const maxScroll = content.scrollHeight - content.clientHeight;
    if (maxScroll <= 0) throw new Error("The regression lesson is not internally scrollable.");
    content.scrollTop = Math.min(295, maxScroll);
    const scrollTop = content.scrollTop;
    notes.click();
    return { scrollTop, maxScroll };
  });

  expect(beforeOpen.scrollTop).toBeGreaterThan(0);
  await expect(page.locator('.lesson-detail-layer[data-detail-kind="notes"]')).toBeVisible();
  const whileOpen = await page.locator(".quiz-content").evaluate((content) => ({
    scrollTop: content.scrollTop,
    maxScroll: content.scrollHeight - content.clientHeight
  }));
  expect(whileOpen.scrollTop).toBe(Math.min(beforeOpen.scrollTop, whileOpen.maxScroll));
  expect(whileOpen.scrollTop).toBeGreaterThan(0);

  await page.locator(".lesson-detail-close").click();
  await expect(page.locator(".lesson-detail-layer")).toHaveCount(0);
  await expect.poll(() => page.locator(".quiz-content").evaluate((content) => content.scrollTop)).toBe(beforeOpen.scrollTop);
  await expect(page.locator('[data-action="open-lesson-detail"][data-detail-kind="notes"]')).toBeFocused();
});

test("long lesson detail notes are keyboard scrollable inside the focus trap", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openCleanApp(page, {
    selectedChapterId: "a1",
    settings: { largeText: true }
  });
  await makeMissionReady(page, "a1-chapter-completion-mission");

  await page.evaluate(() => {
    finishLaunch();
    startLesson("a1-chapter-completion-mission");
    document.querySelector('[data-action="open-lesson-detail"][data-detail-kind="notes"]')?.click();
  });
  await expect(page.locator('.lesson-detail-layer[data-detail-kind="notes"]')).toBeVisible();

  const body = page.locator(".lesson-detail-body");
  await expect(page.locator(".lesson-detail-sheet")).not.toHaveAttribute("aria-describedby", /.+/);
  await expect(page.locator(".quiz-screen")).toHaveAttribute("inert", "");
  await expect(body).toHaveAttribute("role", "region");
  await expect(body).toHaveAttribute("tabindex", "0");
  const geometry = await body.evaluate((element) => ({
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight
  }));
  expect(geometry.scrollHeight).toBeGreaterThan(geometry.clientHeight);

  await expect(page.locator(".lesson-detail-close")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(body).toBeFocused();
  await page.keyboard.press("PageDown");
  await expect.poll(() => body.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press("Tab");
  await expect(page.locator(".lesson-detail-close")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(body).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".lesson-detail-layer")).toHaveCount(0);
  await expect(page.locator(".quiz-screen")).not.toHaveAttribute("inert", "");
  await expect(page.locator('[data-action="open-lesson-detail"][data-detail-kind="notes"]')).toBeFocused();
});

test("same-question help and coachmark updates preserve the internal phone scroll position", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openCleanApp(page);

  const before = await page.evaluate(() => {
    finishLaunch();
    startLesson("a0-greetings-courtesy");
    const index = sessionQuestions.findIndex((question) => question.contextCoachmark && question.hint);
    if (index < 0) throw new Error("A scrollable supported question was not found.");
    activeQuestionIndex = index;
    coachmarkDismissed = false;
    hintOpen = false;
    render();
    const content = document.querySelector(".quiz-content");
    if (!content) throw new Error("The lesson scroller was not rendered.");
    const maxScroll = content.scrollHeight - content.clientHeight;
    if (maxScroll <= 0) throw new Error("The supported phone question is not scrollable.");
    content.scrollTop = Math.min(120, maxScroll);
    const scrollTop = content.scrollTop;
    document.querySelector('[data-action="hint"]')?.click();
    return { scrollTop, maxScroll };
  });

  expect(before.scrollTop).toBeGreaterThan(0);
  await expect(page.locator("#question-help-panel")).toBeVisible();
  await expect.poll(() => page.locator(".quiz-content").evaluate((content) => content.scrollTop)).toBe(before.scrollTop);
  await page.evaluate(() => document.querySelector('[data-action="dismiss-coachmark"]')?.click());
  await expect(page.locator(".question-coachmark")).toHaveCount(0);
  await expect.poll(() => page.locator(".quiz-content").evaluate((content) => content.scrollTop)).toBe(before.scrollTop);
});

test("Android Back follows the lesson close route after transient lesson surfaces are clear", async ({ page }) => {
  await openCleanApp(page);

  const result = await page.evaluate(() => {
    finishLaunch();
    startLesson("a0-greetings-courtesy");
    const index = sessionQuestions.findIndex((question) => !isInfoQuestion(question));
    if (index < 0) throw new Error("A scored lesson question was not found.");
    activeQuestionIndex = index;
    lessonDetailKind = "";
    teachingStep = 0;
    hintOpen = false;
    coachmarkDismissed = true;
    render();
    coachmarkDismissed = true;
    const handled = window.handleNederUrduBack();
    return { handled, screen };
  });

  expect(result).toEqual({ handled: true, screen: "home" });
  await expect(page.locator(".learn-screen")).toBeVisible();
});

test("lesson selection cards never leave the phone viewport", async ({ page }) => {
  for (const viewport of [{ width: 320, height: 568 }, { width: 360, height: 800 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await openCleanApp(page);

    const lessonIds = await page.locator(".path-step").evaluateAll((steps) =>
      steps.slice(0, 7).map((step) => step.dataset.pathLesson)
    );

    for (const lessonId of lessonIds) {
      await page.evaluate((id) => showLessonPreview(id), lessonId);
      const bounds = await page.locator(".learning-preview").evaluate((card) => {
        const rect = card.getBoundingClientRect();
        return { left: rect.left, right: rect.right, viewportWidth: window.innerWidth };
      });
      expect(bounds.left, `${lessonId} at ${viewport.width}px`).toBeGreaterThanOrEqual(0);
      expect(bounds.right, `${lessonId} at ${viewport.width}px`).toBeLessThanOrEqual(bounds.viewportWidth);
      await page.evaluate(() => goHome());
    }
  }
});

test("word-bank tiles select on tap instead of opening definitions", async ({ page }) => {
  await openCleanApp(page);
  await page.evaluate(() => {
    window.NEDERURDU_CHAPTERS[0].lessons.push({
      id: "test-word-bank",
      unit: "مشق",
      title: "لفظوں کا بینک",
      description: "",
      xp: 0,
      questions: [{
        id: "test-word-bank-build",
        type: "build",
        label: "جملہ بنائیں",
        prompt: "میں گھر جاتا ہوں",
        tiles: ["ik", "ga", "naar", "huis"],
        answer: "ik ga naar huis",
        explain: "صحیح جملہ: ik ga naar huis۔"
      }]
    });
    startLesson("test-word-bank");
  });

  await expect(page.locator(".build-bank")).toBeVisible();
  await expect(page.locator(".build-bank .word-help-token")).toHaveCount(0);

  const firstTile = page.locator('[data-action="build-select"]').first();
  const word = await firstTile.textContent();
  await firstTile.click();

  await expect(page.locator(".build-answer .selected-tile")).toHaveCount(1);
  await expect(page.locator(".build-answer")).toContainText(word.trim());
  await expect(page.locator(".word-help-popover")).toHaveCount(0);
});

test("today review starts with eligible introduced skills only", async ({ page }) => {
  await openCleanApp(page, {
    completedLessons: ["a0-letters-1", "a0-start-speaking-mission"],
    lastLessonId: "a0-letters-1",
    lessonMastery: {
      "a0-letters-2": { status: "introduced" },
      "a0-start-speaking-mission": { status: "practiced" }
    }
  });
  await setLessonSkillStatus(page, ["a0-letters-1", "a0-letters-2"]);

  await page.locator('[data-action="settings"]').click();
  await page.locator('[data-action="review"][data-review-kind="today"]').click();
  await expect(page.locator(".quiz-screen")).toBeVisible();
  const review = await page.evaluate(() => {
    const productionTypes = new Set(["reverse", "fill-gap", "build", "sequence", "situation", "short-input"]);
    const originalQuestions = [...sessionQuestions];
    const reviewedSkills = originalQuestions.flatMap(getQuestionSkillIds);
    const introducedProductionIds = originalQuestions
      .filter((question) => (
        productionTypes.has(question.type)
        && getQuestionSkillIds(question).some((skillId) => getSkillStatus(skillId) === "introduced")
      ))
      .map((question) => question.id);
    const question = originalQuestions.find((item) => (
      !isInfoQuestion(item)
      && Array.isArray(item.options)
      && item.options.includes(item.answer)
      && getQuestionSkillIds(item).some((skillId) => getSkillStatus(skillId) === "introduced")
    ));
    const reviewedSkillId = getQuestionSkillIds(question)[0];
    const statusBefore = getSkillStatus(reviewedSkillId);
    activeReview.questions = [question];
    sessionQuestions = [prepareSessionQuestion(question)];
    activeQuestionIndex = 0;
    render();
    chooseAnswer(getActiveQuestion().answer);
    checkAnswer();
    nextQuestion();
    const saved = JSON.parse(localStorage.getItem("nederurdu-progress-v4"));
    return {
      reviewableLessonIds: reviewableLessonsInOrder().map((lesson) => lesson.id),
      reviewableMissionIds: reviewableLessonsInOrder()
        .filter((lesson) => lesson.kind === "mission")
        .map((lesson) => lesson.id),
      reviewedSkills,
      excludedQuestionIds: originalQuestions
        .filter((item) => item.adaptiveReviewEligible === false)
        .map((item) => item.id),
      introducedProductionIds,
      reviewedSkillId,
      statusBefore,
      statusAfter: saved.skillMastery?.[reviewedSkillId]?.status,
      reviewCount: saved.skillReviewHistory?.[reviewedSkillId]?.reviewCount
    };
  });
  const storedStatuses = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).skillMastery, STORAGE_KEY);
  expect(review.reviewableLessonIds).toEqual(expect.arrayContaining(["a0-letters-1", "a0-letters-2"]));
  expect(review.reviewableMissionIds).toEqual([]);
  expect(review.reviewedSkills.length).toBeGreaterThan(0);
  expect(review.reviewedSkills.every((skillId) => ["introduced", "practiced", "secure"].includes(storedStatuses[skillId]?.status))).toBe(true);
  expect(review.excludedQuestionIds).toEqual([]);
  expect(review.introducedProductionIds).toEqual([]);
  expect(review.statusBefore).toBe("introduced");
  expect(review.statusAfter).toBe("introduced");
  expect(review.reviewCount).toBe(1);
});

test("adaptive review persists per-skill spaced-review history", async ({ page }) => {
  await openCleanApp(page, {
    completedLessons: ["a0-letters-1"],
    lastLessonId: "a0-letters-1"
  });
  await setLessonSkillStatus(page, ["a0-letters-1"]);

  const result = await page.evaluate(() => {
    startReview("today");
    const question = sessionQuestions.find((item) => (
      !isInfoQuestion(item)
      && Array.isArray(item.options)
      && item.options.includes(item.answer)
    ));
    activeReview.questions = [question];
    sessionQuestions = [prepareSessionQuestion(question)];
    activeQuestionIndex = 0;
    render();
    chooseAnswer(getActiveQuestion().answer);
    checkAnswer();
    nextQuestion();
    const skillId = getQuestionSkillIds(question)[0];
    const saved = JSON.parse(localStorage.getItem("nederurdu-progress-v4"));
    return {
      skillId,
      history: saved.skillReviewHistory?.[skillId]
    };
  });

  expect(result.skillId).toBeTruthy();
  expect(result.history.reviewCount).toBe(1);
  expect(result.history.intervalDays).toBe(1);
  expect(Date.parse(result.history.lastReviewedAt)).not.toBeNaN();
  expect(Date.parse(result.history.nextDueAt)).toBeGreaterThan(Date.parse(result.history.lastReviewedAt));
});

test("mistake review opens a saved mistake", async ({ page }) => {
  await openCleanApp(page, {
    completedLessons: ["a0-letters-1"],
    lastLessonId: "a0-letters-1",
    mistakes: [{ lessonId: "a0-letters-1", prompt: "a", answer: "حرف a" }]
  });

  await page.locator('[data-action="practice"]').click();
  const review = page.locator('[data-action="review"][data-review-kind="mistakes"]');
  await expect(review).toBeEnabled();
  await review.click();
  await expect(page.locator(".quiz-screen")).toBeVisible();
  await expect(page.locator(".quiz-progress")).toHaveAttribute("aria-label", /پیش رفت|فیصد|مرحلہ|%/);
  await expect(page.locator(".quiz-progress")).not.toHaveAttribute("aria-label", /\d+\s+از\s+\d+/);
  await expect(page.locator(".quiz-count")).toHaveCount(0);
});

test("a correct stable-ID mistake review clears the saved mistake", async ({ page }) => {
  await openCleanApp(page, {
    completedLessons: ["a0-letters-1"],
    lastLessonId: "a0-letters-1",
    mistakes: [{
      lessonId: "a0-letters-1",
      questionId: "a0-letters-1-meaning-01",
      prompt: "a",
      answer: "حرف a"
    }]
  });

  await page.locator('.bottom-nav [data-action="practice"]').click();
  await page.locator('[data-action="review"][data-review-kind="mistakes"]').click();
  await page.evaluate(() => {
    chooseAnswer(getActiveQuestion().answer);
    checkAnswer();
  });
  await page.locator('[data-action="next"]').click();

  const mistakes = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).mistakes, STORAGE_KEY);
  expect(mistakes).toEqual([]);
});

test("old lesson review starts from completed work", async ({ page }) => {
  await openCleanApp(page, {
    completedLessons: ["a0-letters-1", "a0-letters-2"],
    lastLessonId: "a0-letters-2"
  });
  await setLessonSkillStatus(page, ["a0-letters-1", "a0-letters-2"]);

  await page.locator('[data-action="settings"]').click();
  await page.locator('[data-action="review"][data-review-kind="old"]').click();
  await expect(page.locator(".quiz-screen")).toBeVisible();
  await expect(page.locator(".learning-phase-header")).toBeVisible();
});

test("main screens do not overflow horizontally", async ({ page }) => {
  await openCleanApp(page);

  const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  expect(hasOverflow).toBe(false);

  await page.evaluate(() => { finishLaunch(); showLessonPreview("a0-letters-1"); });
  const cardHasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  expect(cardHasOverflow).toBe(false);
  await page.locator('.learning-preview [data-action="start"]').click();
  const lessonHasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  expect(lessonHasOverflow).toBe(false);
});

test("fixed controls and settings rows stay inside the viewport", async ({ page }) => {
  await openCleanApp(page);

  const homeBounds = await page.evaluate(() => {
    const nav = document.querySelector(".bottom-nav").getBoundingClientRect();
    return { left: nav.left, right: nav.right, bottom: nav.bottom, width: innerWidth, height: innerHeight };
  });
  expect(homeBounds.left).toBeGreaterThanOrEqual(-1);
  expect(homeBounds.right).toBeLessThanOrEqual(homeBounds.width + 1);
  expect(homeBounds.bottom).toBeLessThanOrEqual(homeBounds.height + 1);
  expect(homeBounds.height - homeBounds.bottom).toBeGreaterThanOrEqual(0);
  expect(homeBounds.height - homeBounds.bottom).toBeLessThanOrEqual(24);

  await page.locator('[data-action="settings"]').click();
  const settingsInside = await page.evaluate(() => [...document.querySelectorAll(".utility-action,.setting-row")].every((row) => {
    const bounds = row.getBoundingClientRect();
    return bounds.left >= -1 && bounds.right <= innerWidth + 1;
  }));
  expect(settingsInside).toBe(true);

  await page.locator('.bottom-nav [data-action="home"]').click();
  await page.evaluate(() => showLessonPreview("a0-letters-1"));
  await page.locator('.learning-preview [data-action="start"]').click();
  const quizBounds = await page.evaluate(() => {
    const close = document.querySelector(".quiz-close").getBoundingClientRect();
    const footer = document.querySelector(".quiz-action-bar").getBoundingClientRect();
    return { closeLeft: close.left, footerLeft: footer.left, footerRight: footer.right, footerBottom: footer.bottom, width: innerWidth, height: innerHeight };
  });
  expect(quizBounds.closeLeft).toBeLessThan(quizBounds.width / 2);
  expect(quizBounds.footerLeft).toBeGreaterThanOrEqual(-1);
  expect(quizBounds.footerRight).toBeLessThanOrEqual(quizBounds.width + 1);
  expect(quizBounds.footerBottom).toBeLessThanOrEqual(quizBounds.height + 1);
  expect(quizBounds.height - quizBounds.footerBottom).toBeGreaterThanOrEqual(0);
  expect(quizBounds.height - quizBounds.footerBottom).toBeLessThanOrEqual(12);
});

test("every normal lesson produces a valid phased learning run", async ({ page }) => {
  await openCleanApp(page);
  const failures = await page.evaluate((chapterIds) => {
    const phaseRank = { learn: 0, understand: 1, guided: 2, use: 3, check: 4, correction: 5 };
    return window.NEDERURDU_COURSE.lessons
      .filter((lesson) => chapterIds.includes(lesson.chapterId))
      .flatMap((lesson) => (
      lesson.learning.runs.map((run) => {
        const questions = buildLearningFirstSession(lesson, run);
        const phases = questions.map(getQuestionPhase);
        const checkCount = phases.filter((phase) => phase === "check").length;
        const understandQuestions = questions.filter((question) => getQuestionPhase(question) === "understand");
        const firstSupportedUnderstand = understandQuestions.find((question) => !isInfoQuestion(question));
        const coachmarkedUnderstand = understandQuestions.filter((question) => question.contextCoachmark);
        const taskDemonstrationCount = understandQuestions.filter((question) => (
          question.type === "uitleg" && question.taskDemonstration
        )).length;
        const hasUnderstandCoachmark = Boolean(
          firstSupportedUnderstand
          && coachmarkedUnderstand.length === 1
          && coachmarkedUnderstand[0] === firstSupportedUnderstand
          && /[\u0600-\u06ff]/u.test(firstSupportedUnderstand.contextCoachmark)
        );
        const phaseRegression = phases.some((phase, index) => (
          index > 0 && phaseRank[phase] < phaseRank[phases[index - 1]]
        ));
        const invalidMaterializedExercises = questions.filter((question) => {
          const instruction = question.instructionUrdu || question.instruction || "";
          const conceptIds = getQuestionConceptIds(question);
          const skillIds = getQuestionSkillIds(question);
          if (
            !question.id
            || !/[\u0600-\u06ff]/u.test(instruction)
            || !conceptIds.length
            || !skillIds.length
          ) return true;
          if (isInfoQuestion(question)) return false;
          const correctExplanation = question.explainCorrectUrdu || question.correctExplanation || "";
          const wrongExplanation = question.explainWrongUrdu || question.wrongExplanation || "";
          const feedbackCore = (value) => String(value)
            .replace(/^(?:دوبارہ\s+دیکھیں|غلط\s+جواب[؛:،,]?\s*|صحیح\s+جواب[؛:،,]?\s*)+/u, "")
            .replace(/\s+/g, " ")
            .trim();
          const choiceTypes = new Set([
            "meaning", "reverse", "image-choice", "listen-choice",
            "situation", "document-choice", "fill-gap"
          ]);
          const optionExplanations = question.optionExplanationsUrdu
            || question.wrongExplanationsByOption
            || question.optionExplanations
            || question.feedbackByOption;
          const wrongOptions = Array.isArray(question.options)
            ? question.options.filter((option) => option !== question.answer)
            : [];
          const hasSpecificOptionFeedback = !choiceTypes.has(question.type) || (
            optionExplanations
            && wrongOptions.every((option) => {
              const explanation = optionExplanations[option] || "";
              return /[\u0600-\u06ff]/u.test(explanation)
                && String(explanation).includes(String(option))
              && !/اشارہ دیکھیں اور اسی ہدف|مثال دوبارہ (?:ذہن میں لائیں|دیکھیں)|اسی سبق میں مثال کے ساتھ سکھایا گیا/u.test(explanation);
            })
          );
          const usePrompt = String(question.prompt || "");
          const useUrduWords = usePrompt
            .replace(/^\s*حال\s*[:：]\s*/u, "")
            .match(/[\u0600-\u06ff]+/gu) || [];
          const invalidUseContext = getQuestionPhase(question) === "use" && (
            /(?:اس\s+موضوع\s+میں|ضروری\s+آوازیں|اس\s+گفتگو\s+میں\s+پوری\s+بات\s+کہیں|تصویر\s+دیکھیں\s+اور\s+صحیح\s+لفظ\s+چنیں|اس\s+اردو\s+بات\s+کے\s+لیے\s+صحیح\s+Nederlands|یہ\s+(?:معنی|بات)|حال\s*:\s*حال\s*:|\/\/|[،,]{2,})/iu.test(usePrompt)
            || useUrduWords.length < 3
          );
          return !/[\u0600-\u06ff]/u.test(correctExplanation)
            || !/[\u0600-\u06ff]/u.test(wrongExplanation)
            || feedbackCore(correctExplanation) === feedbackCore(wrongExplanation)
            || !hasSpecificOptionFeedback
            || invalidUseContext
            || (question.type === "short-input" && (!question.optional || !question.fallbackTiles?.length));
        }).map((question) => question.id);
        return {
          id: `${lesson.id}/${run.id}`,
          count: questions.length,
          firstPhase: phases[0],
          checkCount,
          phaseRegression,
          hasUnderstandCoachmark,
          taskDemonstrationCount,
          invalidMaterializedExercises
        };
      })
    )).filter((result) => (
      result.count === 0
      || result.firstPhase !== "learn"
      || result.checkCount < 4
      || result.checkCount > 6
      || result.phaseRegression
      || !result.hasUnderstandCoachmark
      || result.taskDemonstrationCount !== 0
      || result.invalidMaterializedExercises.length
    ));
  }, CURRENT_CHAPTER_GATE_IDS);

  expect(failures).toEqual([]);
});

test("A0 promises, practical labels, topic strands, and unit missions match owned learning", async ({ page }) => {
  test.setTimeout(120_000);
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const a0 = course.chapters.find((chapter) => chapter.id === "a0");
    const lessons = new Map(course.lessons.map((lesson) => [lesson.id, lesson]));
    const concepts = new Map(course.concepts.map((concept) => [concept.id, concept]));
    const skills = new Map(course.skills.map((skill) => [skill.id, skill]));
    const missions = new Map(course.missions.map((mission) => [mission.id, mission]));
    const units = new Map(course.units.map((unit) => [unit.id, unit]));
    const a0LessonIds = new Set(a0.lessonIds);
    const a0Concepts = course.concepts.filter((concept) => a0LessonIds.has(concept.introducedInLessonId));
    const a0Patterns = course.patterns.filter((pattern) => a0LessonIds.has(pattern.lessonId));
    const normalize = (value) => String(value || "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9\u0600-\u06ff]+/g, " ")
      .trim()
      .replace(/\s+/g, " ");
    const latinTokens = (value) => (
      String(value || "").match(/[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'-]*/g) || []
    ).map((token) => normalize(token));
    const outcomeScaffold = new Set([
      "nederlands", "a", "b", "ali", "sara", "ahmed", "fatima",
      "amsterdam", "rotterdam", "utrecht", "nederland", "digid", "iban",
      "bsn", "www", "nl", "a0", "a1", "a2", "letters", "tool",
      "whatsapp", "sms", "wifi", "wi-fi"
    ]);
    const grammarFirst = /(?:\bgrammar\b|\bgrammatica\b|\bwerkwoorden?\b|\bnaamwoorden?\b|\bvoornaamwoorden?\b|\blidwoorden?\b|\bwoordvolgorde\b|\bzinsvolgorde\b|\bverleden\s+tijd\b|\bvoltooid(?:e)?\s+tijd\b|\btegenwoordige\s+tijd\b|\bperfectum\b|\b(?:scheidbare|splitsbare)\s+werkwoorden?\b|قواعد|گرامر|لفظوں\s+کی\s+ترتیب|جملے\s+کی\s+ترتیب|حال\s+کا\s+زمانہ|ماضی\s+کا\s+زمانہ|مستقبل\s+کا\s+زمانہ)/iu;
    const labelFailures = [
      ...a0.lessonIds.map((id) => lessons.get(id)).filter((lesson) => (
        !/[\u0600-\u06ff]/u.test(lesson.unit || "") || grammarFirst.test(lesson.unit || "")
      )).map((lesson) => `${lesson.id}:${lesson.unit}`),
      ...a0.unitIds.map((id) => units.get(id)).filter((unit) => {
        const label = unit?.title || unit?.name || unit?.label || "";
        return !/[\u0600-\u06ff]/u.test(label) || grammarFirst.test(label);
      }).map((unit) => `${unit.id}:${unit.title || unit.name || unit.label || ""}`)
    ];
    const promiseMismatches = a0.lessonIds.map((id) => lessons.get(id)).flatMap((lesson) => {
      const allowedTokens = new Set(outcomeScaffold);
      const allowedConceptIds = new Set([
        ...(lesson.conceptIds || []),
        ...(lesson.prerequisites?.skillIds || [])
          .map((skillId) => skills.get(skillId)?.conceptId)
          .filter(Boolean)
      ]);
      for (const conceptId of allowedConceptIds) {
        const concept = concepts.get(conceptId);
        for (const token of latinTokens(`${concept?.dutch || ""} ${concept?.audioText || ""}`)) {
          allowedTokens.add(token);
        }
      }
      for (const token of (lesson.outcomeContextTerms || []).flatMap(latinTokens)) {
        allowedTokens.add(token);
      }
      const unowned = [...new Set(
        latinTokens(`${lesson.description || ""} ${lesson.outcomeUrdu || ""}`)
          .filter((token) => !allowedTokens.has(token))
      )];
      return unowned.length ? [`${lesson.id}:${unowned.join(",")}`] : [];
    });
    const targetCorpus = [
      ...a0Concepts.flatMap((concept) => [concept.dutch, concept.audioText]),
      ...a0Patterns.flatMap((pattern) => [pattern.modelDutch, pattern.highlight])
    ].map(normalize).filter(Boolean);
    const covers = (pattern) => targetCorpus.some((target) => pattern.test(target));
    const requiredTopics = [
      ["greetings", /^(?:hallo|goedemorgen|goedemiddag|goedenavond|dag|tot ziens)$/i],
      ["help", /(?:begrijp|herhalen|langzamer|helpen|betekent)/i],
      ["yes-no", /^(?:ja|nee)$/i],
      ["sounds", /^[a-z]$/i],
      ["identity", /^(?:ik heet|hoe heet u|mijn naam is(?:\s+.+)?)$/i],
      ["pronouns", /^(?:ik|jij|u|hij|zij|wij)$/i],
      ["being-having", /^(?:ben|bent|is|heb|hebt|heeft|hebben)$/i],
      ["numbers", /^(?:nul|een|twee|drie|vier|vijf|zes|zeven|acht|negen|tien|elf)$/i],
      ["time", /^(?:uur|maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag)$/i],
      ["address", /^(?:adres|straat|huisnummer|postcode|woonplaats|telefoonnummer|e-mailadres)$/i],
      ["family", /^(?:familie|gezin)$/i],
      ["home", /^(?:huis|het huis|kamer|keuken|badkamer|sleutel|verwarming)$/i],
      ["food", /^(?:brood|rijst|melk|koffie|thee|fruit|groente|water)$/i],
      ["shopping", /^(?:winkel|supermarkt|prijs|kassa|bon|pinnen|betalen)$/i],
      ["transport", /^(?:bus|trein|station|halte|kaartje)$/i],
      ["health", /^(?:ziek|pijn|dokter|apotheek|medicijn|ziekenhuis|ambulance)$/i],
      ["school", /^(?:school|docent|klas|schooltijd|afwezig)$/i],
      ["work", /^(?:werk|werken|collega|leidinggevende|pauze)$/i],
      ["safety", /^(?:gevaar|verboden|stop|bel 112|ingang|uitgang)$/i]
    ];
    const missingTopics = requiredTopics
      .filter(([, pattern]) => !covers(pattern))
      .map(([topic]) => topic);
    const familyRoles = [
      ["collective", /^(?:familie|gezin)$/i],
      ["parent", /^(?:moeder|vader|ouder|ouders)$/i],
      ["close-relation", /^(?:broer|zus|zoon|dochter|kind|kinderen|partner)$/i]
    ];
    const missingFamilyRoles = familyRoles
      .filter(([, pattern]) => !covers(pattern))
      .map(([role]) => role);
    const lessonPosition = new Map(a0.lessons.map((lesson, index) => [lesson.id, index]));
    const identity = a0Concepts.find((concept) => (
      /^(?:ik heet|hoe heet u|mijn naam is(?:\s+.+)?)$/i.test(normalize(concept.dutch))
    ));
    const number = a0Concepts.find((concept) => (
      /^(?:nul|een|twee|drie|vier|vijf|zes|zeven|acht|negen|tien|elf)$/i.test(normalize(concept.dutch))
      && /(?:number|time|date|appointment)/i.test(concept.introducedInLessonId || "")
    ));
    const identityOrder = identity && number
      && lessonPosition.get(identity.introducedInLessonId) < lessonPosition.get(number.introducedInLessonId)
      ? []
      : [`${identity?.id || "missing"}:${number?.id || "missing"}`];
    const baseIkBen = a0Concepts.find((concept) => normalize(concept.dutch) === "ik ben");
    const earlyUnmarkedChunks = baseIkBen ? a0Concepts.filter((concept) => {
      const lesson = lessons.get(concept.introducedInLessonId);
      const block = (lesson?.teachingBlocks || []).find((item) => item.conceptId === concept.id);
      const mode = normalize(
        concept.learningMode || concept.teachingMode || concept.conceptType || concept.kind
        || block?.mode || block?.teachingMode || block?.kind
      );
      const explicitChunk = concept.atomicChunk === true
        || concept.teachAsChunk === true
        || ["atomic chunk", "whole phrase", "practical chunk"].includes(mode);
      return /^ik ben\s+.+/i.test(normalize(concept.dutch))
        && lessonPosition.get(concept.introducedInLessonId) < lessonPosition.get(baseIkBen.introducedInLessonId)
        && !explicitChunk;
    }).map((concept) => concept.id) : [];
    const missionCoverageFailures = a0.unitIds.flatMap((unitId) => {
      const unit = units.get(unitId);
      const representedLessonIds = new Set(
        (unit.missionIds || [])
          .map((missionId) => missions.get(missionId))
          .filter(Boolean)
          .flatMap((mission) => mission.assessmentSkillIds || [])
          .map((skillId) => skills.get(skillId)?.introducedInLessonId)
          .filter((lessonId) => (unit.lessonIds || []).includes(lessonId))
      );
      const missing = (unit.lessonIds || []).filter((lessonId) => !representedLessonIds.has(lessonId));
      return missing.length ? [`${unit.id}:${missing.join(",")}`] : [];
    });
    return {
      labelFailures,
      promiseMismatches,
      missingTopics,
      missingFamilyRoles,
      identityOrder,
      earlyUnmarkedChunks,
      missionCoverageFailures
    };
  });

  expect(audit.labelFailures).toEqual([]);
  expect(audit.promiseMismatches).toEqual([]);
  expect(audit.missingTopics).toEqual([]);
  expect(audit.missingFamilyRoles).toEqual([]);
  expect(audit.identityOrder).toEqual([]);
  expect(audit.earlyUnmarkedChunks).toEqual([]);
  expect(audit.missionCoverageFailures).toEqual([]);
});

test("normal lesson sessions teach and recognise each skill before production", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const hardTypes = new Set(["fill-gap", "situation", "sequence", "build", "short-input"]);
    return window.NEDERURDU_COURSE.lessons
      .flatMap((lesson) => {
        const previouslyLearnedSkills = new Set();
        return lesson.learning.runs.map((run) => {
          const questions = buildLearningFirstSession(lesson, run);
          const taught = new Set(previouslyLearnedSkills);
          const recognised = new Set(previouslyLearnedSkills);
          const failures = [];
          for (const question of questions) {
            const phase = getQuestionPhase(question);
            const skillIds = getQuestionSkillIds(question);
            if (phase === "learn") skillIds.forEach((skillId) => taught.add(skillId));
            if (phase === "understand") {
              for (const skillId of skillIds) {
                if (!taught.has(skillId)) failures.push(`${question.id}:not-taught:${skillId}`);
                recognised.add(skillId);
              }
            }
            if (hardTypes.has(question.type) && ["guided", "use", "check"].includes(phase)) {
              for (const skillId of skillIds) {
                if (!taught.has(skillId)) failures.push(`${question.id}:not-taught:${skillId}`);
                if (!recognised.has(skillId)) failures.push(`${question.id}:not-recognised:${skillId}`);
              }
            }
          }
          for (const skillId of run.skillIds || []) previouslyLearnedSkills.add(skillId);
          return { id: `${lesson.id}/${run.id}`, failures };
        });
      }).filter((lesson) => lesson.failures.length);
  });

  expect(audit).toEqual([]);
});

test("quiz check button enables and feedback appears", async ({ page }) => {
  await openCleanApp(page);
  await page.evaluate(() => window.startLesson("a0-letters-1"));

  await page.evaluate(() => {
    while (isInfoQuestion(getActiveQuestion())) continueInfoStep();
  });
  const checkButton = page.locator('[data-action="check"]');
  await expect(checkButton).toBeDisabled();
  await page.locator('[data-action="choose"]').first().click();
  await expect(checkButton).toBeEnabled();
  await checkButton.click();
  await expect(page.locator(".quiz-feedback-panel")).toBeVisible();
  await expect(page.locator('[data-action="next"]')).toBeEnabled();
});

test("feedback stays compact while complete answer-specific Urdu explanations remain available", async ({ page }) => {
  await openCleanApp(page);
  const lessonId = await page.evaluate(() => window.NEDERURDU_COURSE.lessons[0].id);

  const correctFeedback = await page.evaluate((id) => {
    startLesson(id);
    const index = sessionQuestions.findIndex((question) => (
      getQuestionPhase(question) === "check"
      && Array.isArray(question.options)
      && question.options.length > 1
    ));
    activeQuestionIndex = index;
    render();
    const question = getActiveQuestion();
    chooseAnswer(question.answer);
    checkAnswer();
    return { explanation: getFullFeedbackExplanation(question, true), answer: question.answer };
  }, lessonId);
  await expect(page.locator(".quiz-feedback-panel.correct .feedback-answer")).toContainText(correctFeedback.answer);
  if (correctFeedback.explanation.length > 105) {
    await settle(page);
    await page.locator('.quiz-feedback-panel.correct [data-detail-kind="feedback"]').click();
    await expect(page.locator('.lesson-detail-layer[data-detail-kind="feedback"]')).toBeVisible();
    await expect(page.locator(".lesson-detail-sheet")).toContainText(correctFeedback.explanation);
    await page.locator(".lesson-detail-close").click();
  } else {
    await expect(page.locator(".quiz-feedback-panel.correct .feedback-reason")).toContainText(correctFeedback.explanation);
  }

  const selectedFeedback = await page.evaluate(() => {
    for (const lesson of window.NEDERURDU_COURSE.lessons) {
      startLesson(lesson.id);
      const index = sessionQuestions.findIndex((question) => {
        const explanations = question.optionExplanationsUrdu
          || question.wrongExplanationsByOption
          || question.optionExplanations
          || question.feedbackByOption;
        return getQuestionPhase(question) === "check"
          && Array.isArray(question.options)
          && question.options.some((option) => option !== question.answer && explanations?.[option]?.length > 115);
      });
      if (index < 0) continue;
      activeQuestionIndex = index;
      render();
      const question = getActiveQuestion();
      const explanations = question.optionExplanationsUrdu
        || question.wrongExplanationsByOption
        || question.optionExplanations
        || question.feedbackByOption;
      const selected = question.options.find((option) => option !== question.answer && explanations?.[option]?.length > 115);
      chooseAnswer(selected);
      checkAnswer();
      return {
        selected,
        answer: question.answer,
        explanation: explanations[selected],
        generic: question.wrongExplanation
      };
    }
    throw new Error("No Independent Check choice has option-specific wrong feedback.");
  });
  expect(selectedFeedback.explanation).toContain(selectedFeedback.selected);
  await expect(page.locator(".quiz-feedback-panel.wrong .feedback-answer")).toContainText(selectedFeedback.answer);
  await settle(page);
  await page.locator('.quiz-feedback-panel.wrong [data-detail-kind="feedback"]').click();
  await expect(page.locator('.lesson-detail-layer[data-detail-kind="feedback"]')).toBeVisible();
  await expect(page.locator(".lesson-detail-sheet")).toContainText(selectedFeedback.explanation);
  await page.locator(".lesson-detail-close").click();
  if (selectedFeedback.generic !== selectedFeedback.explanation) {
    await expect(page.locator(".quiz-feedback-panel.wrong")).not.toContainText(selectedFeedback.generic);
  }
  const correctionExplanation = await page.evaluate(() => {
    nextQuestion();
    while (screen === "lesson" && getQuestionPhase(getActiveQuestion()) !== "correction") {
      const question = getActiveQuestion();
      if (isInfoQuestion(question)) {
        continueInfoStep();
        continue;
      }
      chooseAnswer(question.answer);
      checkAnswer();
      nextQuestion();
    }
    if (screen !== "lesson" || getActiveQuestion().type !== "correction-teach") {
      throw new Error("The selected wrong answer did not produce a correction teaching card.");
    }
    return getActiveQuestion().wrongExplanation;
  });
  expect(correctionExplanation).toBe(selectedFeedback.explanation);
  await expect(page.locator(".correction-teaching-card")).not.toContainText(selectedFeedback.explanation);
  await page.locator('.correction-teaching-card [data-detail-kind="correction"]').click();
  await expect(page.locator('.lesson-detail-layer[data-detail-kind="correction"]')).toBeVisible();
  await expect(page.locator(".lesson-detail-sheet")).toContainText(selectedFeedback.explanation);
});

test("long feedback leaves every lesson and answer reachable above the fixed footer", async ({ page }) => {
  await openCleanApp(page);
  await page.evaluate(() => finishLaunch());
  await expect(page.locator(".launch-screen")).toHaveCount(0, { timeout: 3_000 });
  const candidate = await page.evaluate(() => {
    let longest = null;
    for (const lesson of window.NEDERURDU_COURSE.lessons) {
      startLesson(lesson.id);
      for (const question of sessionQuestions) {
        const explanations = question.optionExplanationsUrdu
          || question.wrongExplanationsByOption
          || question.optionExplanations
          || question.feedbackByOption;
        if (!Array.isArray(question.options) || !explanations) continue;
        for (const option of question.options) {
          const explanation = option !== question.answer ? explanations[option] : "";
          if (!explanation || explanation.length <= (longest?.length || 0)) continue;
          longest = {
            lessonId: lesson.id,
            questionId: question.id,
            selected: option,
            length: explanation.length
          };
        }
      }
    }
    if (!longest) throw new Error("No answer-specific feedback candidate found.");
    return longest;
  });

  expect(candidate.length).toBeGreaterThan(115);
  for (const viewport of [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 }
  ]) {
    await page.setViewportSize(viewport);
    await page.evaluate(({ lessonId, questionId, selected }) => {
      startLesson(lessonId);
      const index = sessionQuestions.findIndex((question) => question.id === questionId);
      if (index < 0) throw new Error(`Feedback question ${questionId} was not restored.`);
      activeQuestionIndex = index;
      render();
      chooseAnswer(selected);
      checkAnswer();
      window.scrollTo(0, document.documentElement.scrollHeight);
    }, candidate);
    await expect(page.locator(".quiz-feedback-panel.wrong")).toBeVisible();
    await settle(page);

    const geometry = await page.evaluate(() => {
      const panel = document.querySelector(".quiz-feedback-panel");
      const content = document.querySelector(".quiz-content");
      const action = panel?.querySelector(".quiz-action");
      const panelRect = panel?.getBoundingClientRect();
      const contentRect = content?.getBoundingClientRect();
      const actionRect = action?.getBoundingClientRect();
      const hit = actionRect
        ? document.elementFromPoint(actionRect.left + actionRect.width / 2, actionRect.top + actionRect.height / 2)
        : null;
      return {
        panel: panelRect && {
          left: panelRect.left,
          right: panelRect.right,
          top: panelRect.top,
          bottom: panelRect.bottom,
          height: panelRect.height
        },
        contentBottom: contentRect?.bottom,
        lastChoiceBottomAfterScroll: (() => {
          if (!content) return null;
          content.scrollTop = content.scrollHeight;
          const choices = [...content.querySelectorAll(".choice-button")];
          return choices.length ? Math.max(...choices.map((choice) => choice.getBoundingClientRect().bottom)) : null;
        })(),
        scrollWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        action: actionRect && {
          left: actionRect.left,
          right: actionRect.right,
          top: actionRect.top,
          bottom: actionRect.bottom
        },
        panelScrollTop: panel?.scrollTop,
        panelScrollHeight: panel?.scrollHeight,
        panelClientHeight: panel?.clientHeight,
        hit: hit?.className || hit?.tagName || null,
        actionHit: Boolean(action && hit && (hit === action || action.contains(hit)))
      };
    });

    expect(geometry.scrollWidth, `${viewport.width}px horizontal overflow`).toBeLessThanOrEqual(geometry.viewportWidth + 1);
    expect(geometry.panel.left, `${viewport.width}px feedback left`).toBeGreaterThanOrEqual(0);
    expect(geometry.panel.right, `${viewport.width}px feedback right`).toBeLessThanOrEqual(geometry.viewportWidth);
    expect(geometry.panel.bottom, `${viewport.width}px feedback bottom`).toBeLessThanOrEqual(geometry.viewportHeight + 1);
    expect(geometry.panel.height, `${viewport.width}px feedback height`).toBeLessThanOrEqual(geometry.viewportHeight * 0.5);
    expect(geometry.lastChoiceBottomAfterScroll, `${viewport.width}px answers clear of the feedback panel`).toBeLessThanOrEqual(geometry.panel.top + 1);
    expect(geometry.actionHit, `${viewport.width}px feedback action hit target ${JSON.stringify(geometry)}`).toBe(true);
  }
});

test("tablet coachmark and open help keep every listening choice reachable above the footer", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await openCleanApp(page, { selectedChapterId: "a2" });
  await page.evaluate(() => {
    finishLaunch();
    startLesson("a2-separable-verbs-routine");
    const index = sessionQuestions.findIndex((question) => (
      getQuestionPhase(question) === "understand" && question.type === "listen-choice"
    ));
    if (index < 0) throw new Error("A2 Understand listening question was not found.");
    activeQuestionIndex = index;
    coachmarkDismissed = false;
    render();
    hintOpen = true;
    render();
  });

  await expect(page.locator(".question-coachmark")).toBeVisible();
  await expect(page.locator(".question-help-panel")).toBeVisible();
  await expect(page.locator(".listening-question .choice-button")).toHaveCount(3);

  const geometry = await page.evaluate(() => {
    const content = document.querySelector(".quiz-content");
    const footer = document.querySelector(".quiz-action-bar");
    const phaseHeader = document.querySelector(".learning-phase-header");
    const surface = document.querySelector(".listening-question");
    const choices = surface?.querySelector(".choices");
    const buttons = Array.from(surface?.querySelectorAll(".choice-button") || []);
    if (!content || !footer || !phaseHeader || !surface || !choices || buttons.length === 0) {
      throw new Error("Listening geometry could not be measured.");
    }

    content.scrollTop = 0;
    const footerTop = footer.getBoundingClientRect().top;
    const contentTop = content.getBoundingClientRect().top;
    const surfaceRect = surface.getBoundingClientRect();
    const choicesRect = choices.getBoundingClientRect();
    const contained = surfaceRect.bottom >= choicesRect.bottom - 1;
    const maxScroll = content.scrollHeight - content.clientHeight;
    const reachable = buttons.map((button) => {
      content.scrollTop = 0;
      const initial = button.getBoundingClientRect();
      const needed = Math.max(0, initial.bottom - footerTop + 8);
      content.scrollTop = Math.min(maxScroll, needed);
      const rect = button.getBoundingClientRect();
      return {
        top: rect.top,
        bottom: rect.bottom,
        fullyVisible: rect.top >= contentTop - 1 && rect.bottom <= footerTop + 1
      };
    });
    content.scrollTop = maxScroll;
    const phaseHeaderRect = phaseHeader.getBoundingClientRect();
    const headerHit = document.elementFromPoint(
      phaseHeaderRect.left + phaseHeaderRect.width / 2,
      phaseHeaderRect.top + phaseHeaderRect.height / 2
    );
    const headerBackground = getComputedStyle(phaseHeader).backgroundColor;
    const backgroundParts = headerBackground.match(/[\d.]+/g)?.map(Number) || [];
    const headerAlpha = backgroundParts.length >= 4 ? backgroundParts[3] : 1;

    return {
      contained,
      clientHeight: content.clientHeight,
      scrollHeight: content.scrollHeight,
      maxScroll,
      reachable,
      stickyHeader: {
        alpha: headerAlpha,
        ownsHit: Boolean(headerHit && (headerHit === phaseHeader || phaseHeader.contains(headerHit)))
      },
      scrollWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth
    };
  });

  expect(geometry.contained, JSON.stringify(geometry)).toBe(true);
  expect(geometry.scrollHeight, JSON.stringify(geometry)).toBeGreaterThan(geometry.clientHeight);
  expect(geometry.maxScroll, JSON.stringify(geometry)).toBeGreaterThan(0);
  expect(geometry.stickyHeader.alpha, JSON.stringify(geometry)).toBeGreaterThanOrEqual(0.98);
  expect(geometry.stickyHeader.ownsHit, JSON.stringify(geometry)).toBe(true);
  expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.viewportWidth + 1);
  for (const [index, choice] of geometry.reachable.entries()) {
    expect(choice.fullyVisible, `choice ${index + 1}: ${JSON.stringify(geometry)}`).toBe(true);
  }
});

test("correction waits for the full Independent Check and recap clears every resolved miss", async ({ page }) => {
  await openCleanApp(page);
  const ordering = await page.evaluate(() => {
    let selected = null;
    for (const lesson of window.NEDERURDU_COURSE.lessons) {
      startLesson(lesson.id);
      const scored = sessionQuestions.filter((question) => !isInfoQuestion(question));
      const supported = scored.find((question) => (
        ["understand", "guided"].includes(getQuestionPhase(question))
        && Array.isArray(question.options)
        && question.options.some((option) => option !== question.answer)
      ));
      const checks = scored.filter((question) => getQuestionPhase(question) === "check");
      const allChoiceBased = scored.every((question) => (
        Array.isArray(question.options)
        && question.options.includes(question.answer)
        && question.options.some((option) => option !== question.answer)
      ));
      if (supported && checks.length >= 4 && allChoiceBased) {
        selected = { lesson, supported, checks };
        break;
      }
    }
    if (!selected) throw new Error("No choice-based learning run was available for correction coverage.");

    const originalCheckIds = selected.checks.map((question) => question.id);
    const failedIds = new Set([selected.supported.id, originalCheckIds[0]]);
    const answeredCheckIds = [];
    while (screen === "lesson" && getQuestionPhase(getActiveQuestion()) !== "correction") {
      const question = getActiveQuestion();
      if (isInfoQuestion(question)) {
        continueInfoStep();
        continue;
      }
      const phase = getQuestionPhase(question);
      if (phase === "check") answeredCheckIds.push(question.id);
      const answer = failedIds.has(question.id)
        ? question.options.find((option) => option !== question.answer)
        : question.answer;
      chooseAnswer(answer);
      checkAnswer();
      nextQuestion();
    }

    const firstCorrectionIndex = sessionQuestions.findIndex((question) => question.type === "correction-teach");
    return {
      lessonId: selected.lesson.id,
      supportedMissId: selected.supported.id,
      checkMissId: originalCheckIds[0],
      originalCheckIds,
      answeredCheckIds,
      originalCheckIndices: originalCheckIds.map((id) => sessionQuestions.findIndex((question) => question.id === id)),
      firstCorrectionIndex,
      activePhase: getQuestionPhase(getActiveQuestion()),
      activeType: getActiveQuestion().type
    };
  });

  expect(ordering.answeredCheckIds).toEqual(ordering.originalCheckIds);
  expect(Math.max(...ordering.originalCheckIndices)).toBeLessThan(ordering.firstCorrectionIndex);
  expect(ordering.activePhase).toBe("correction");
  expect(ordering.activeType).toBe("correction-teach");
  await expect(page.locator(".correction-teaching-card")).toBeVisible();
  await expect(page.locator(".learning-phase-step.phase-correction.active")).toBeVisible();

  const resolution = await page.evaluate(() => {
    const retryRoots = [];
    while (screen === "lesson") {
      const question = getActiveQuestion();
      if (question.type === "correction-teach") {
        continueInfoStep();
        continue;
      }
      if (!question.correctionRetry || getQuestionPhase(question) !== "correction") {
        throw new Error(`Unexpected question during correction: ${question.id}`);
      }
      retryRoots.push(question.correctionRootId);
      chooseAnswer(question.answer);
      checkAnswer();
      nextQuestion();
    }
    const expectedAttempts = sessionAnswers
      .filter((answer) => answer.phase !== "correction")
      .reduce((counts, answer) => {
        for (const skillId of getQuestionSkillIds(answer)) {
          counts[skillId] = (counts[skillId] || 0) + 1;
        }
        return counts;
      }, {});
    const saved = JSON.parse(localStorage.getItem("nederurdu-progress-v4"));
    return {
      retryRoots,
      result: lessonResult,
      finalScreen: screen,
      correctionAttemptCount: sessionAnswers.filter((answer) => answer.phase === "correction").length,
      attemptsExcludeCorrection: Object.entries(expectedAttempts).every(([skillId, total]) => (
        saved.skillAttempts?.[skillId]?.total === total
      ))
    };
  });
  expect(new Set(resolution.retryRoots)).toEqual(new Set([ordering.supportedMissId, ordering.checkMissId]));
  expect(resolution.result.correctedCount).toBe(2);
  expect(resolution.result.unresolvedCount).toBe(0);
  expect(resolution.finalScreen).toBe("complete");
  expect(resolution.correctionAttemptCount).toBeGreaterThan(0);
  expect(resolution.attemptsExcludeCorrection).toBe(true);
  await expect(page.locator(".learning-recap")).toBeVisible();
  await expect(
    page.locator(".learning-recap > div > span").filter({ hasText: "دوبارہ دہرائیں" }).locator("strong")
  ).toHaveText("0");
});

test("a wrong supported retry loops inside Correction until it is corrected", async ({ page }) => {
  await openCleanApp(page);
  const rootQuestionId = await page.evaluate(() => {
    const lesson = window.NEDERURDU_COURSE.lessons.find((candidate) => {
      startLesson(candidate.id);
      return sessionQuestions.some((question) => (
        getQuestionPhase(question) === "check"
        && Array.isArray(question.options)
        && question.options.some((option) => option !== question.answer)
      ));
    });
    startLesson(lesson.id);
    const index = sessionQuestions.findLastIndex((question) => (
      getQuestionPhase(question) === "check"
      && Array.isArray(question.options)
      && question.options.some((option) => option !== question.answer)
    ));
    activeQuestionIndex = index;
    render();
    const question = getActiveQuestion();
    chooseAnswer(question.options.find((option) => option !== question.answer));
    checkAnswer();
    return question.id;
  });

  await page.locator('[data-action="next"]').click();
  await expect(page.locator(".correction-teaching-card")).toBeVisible();
  await page.locator('[data-action="continue-info"]').click();
  await expect(page.locator(".correction-retry-banner")).toBeVisible();

  const firstRetryId = await page.evaluate(() => {
    const question = getActiveQuestion();
    chooseAnswer(question.options.find((option) => option !== question.answer));
    checkAnswer();
    return question.id;
  });
  await expect(page.locator(".quiz-feedback-panel.wrong")).toBeVisible();
  await page.locator('[data-action="next"]').click();
  await expect(page.locator(".correction-teaching-card")).toBeVisible();
  await expect(page.locator(".learning-phase-step.phase-correction.active")).toBeVisible();
  await page.locator('[data-action="continue-info"]').click();

  const loop = await page.evaluate(() => {
    const question = getActiveQuestion();
    const result = {
      retryId: question.id,
      rootId: question.correctionRootId,
      correctionRetry: question.correctionRetry,
      phase: getQuestionPhase(question)
    };
    chooseAnswer(question.answer);
    checkAnswer();
    return result;
  });
  expect(loop.phase).toBe("correction");
  expect(loop.correctionRetry).toBe(true);
  expect(loop.rootId).toBe(rootQuestionId);
  expect(loop.retryId).not.toBe(firstRetryId);
  await expect(page.locator(".quiz-feedback-panel.correct")).toBeVisible();
});

test("incorrect Guided and Use work stays unpracticed until supported correction succeeds", async ({ page }) => {
  await openCleanApp(page);
  const result = await page.evaluate(() => {
    const lesson = window.NEDERURDU_COURSE.lessons.find((candidate) => (
      candidate.learning?.runs?.some((run) => {
        const questions = buildLearningFirstSession(candidate, run);
        const scored = questions.filter((question) => !isInfoQuestion(question));
        return questions.some((question) => getQuestionPhase(question) === "use")
          && scored.length > 0
          && scored.every((question) => (
            Array.isArray(question.options)
            && question.options.includes(question.answer)
            && question.options.some((option) => option !== question.answer)
          ))
          && scored.some((question) => ["understand", "guided"].includes(getQuestionPhase(question)));
      })
    ));
    if (!lesson) throw new Error("No choice-based run is available for practiced-skill coverage.");
    startLesson(lesson.id);
    const runSkillIds = [...activeLearningRun.skillIds];
    const targetPracticeQuestion = sessionQuestions.find((question) => (
      !isInfoQuestion(question)
      && ["guided", "use"].includes(getQuestionPhase(question))
      && getQuestionSkillIds(question).length
    ));
    const targetSkillId = getQuestionSkillIds(targetPracticeQuestion)[0];
    const missedPracticeIds = [];
    let guard = 0;
    while (screen === "lesson" && getQuestionPhase(getActiveQuestion()) !== "check" && guard < 200) {
      const question = getActiveQuestion();
      if (isInfoQuestion(question)) {
        continueInfoStep();
      } else {
        const shouldMiss = ["guided", "use"].includes(getQuestionPhase(question))
          && getQuestionSkillIds(question).includes(targetSkillId);
        const answer = shouldMiss
          ? question.options.find((option) => option !== question.answer)
          : question.answer;
        if (shouldMiss) missedPracticeIds.push(question.id);
        chooseAnswer(answer);
        checkAnswer();
        nextQuestion();
      }
      guard += 1;
    }
    if (!missedPracticeIds.length || getQuestionPhase(getActiveQuestion()) !== "check") {
      throw new Error("The run did not reach Independent Check after incorrect Guided/Use work.");
    }
    const atCheck = JSON.parse(localStorage.getItem("nederurdu-progress-v4"));
    const missionProbe = {
      kind: "mission",
      prerequisiteSkillIds: runSkillIds,
      assessmentSkillIds: runSkillIds,
      learning: {}
    };
    const targetStatusAtCheck = atCheck.skillMastery?.[targetSkillId]?.status;
    const missingForMission = getMissingPrerequisites(missionProbe);

    while (screen === "lesson" && guard < 500) {
      const question = getActiveQuestion();
      if (isInfoQuestion(question)) {
        continueInfoStep();
      } else {
        chooseAnswer(question.answer);
        checkAnswer();
        nextQuestion();
      }
      guard += 1;
    }
    const saved = JSON.parse(localStorage.getItem("nederurdu-progress-v4"));
    return {
      missedPracticeIds,
      targetSkillId,
      targetStatusAtCheck,
      missingForMission,
      corrected: missedPracticeIds.every((questionId) => correctedCheckQuestionIds.has(questionId)),
      finalStatuses: runSkillIds.map((skillId) => saved.skillMastery?.[skillId]?.status),
      finalScreen: screen
    };
  });

  expect(result.missedPracticeIds.length).toBeGreaterThan(0);
  expect(result.targetStatusAtCheck).not.toBe("practiced");
  expect(result.targetStatusAtCheck).not.toBe("secure");
  expect(result.missingForMission).toContain(result.targetSkillId);
  expect(result.corrected).toBe(true);
  expect(result.finalStatuses.every((status) => status === "secure")).toBe(true);
  expect(result.finalScreen).toBe("complete");
});

test("all-wrong Guided and Use work cannot unlock a practiced-skill mission", async ({ page }) => {
  await openCleanApp(page);
  const result = await page.evaluate(() => {
    const lesson = window.NEDERURDU_COURSE.lessons.find((candidate) => (
      candidate.learning?.runs?.some((run) => {
        const questions = buildLearningFirstSession(candidate, run);
        const practice = questions.filter((question) => (
          !isInfoQuestion(question)
          && ["guided", "use"].includes(getQuestionPhase(question))
        ));
        return practice.length > 0 && practice.every((question) => (
          Array.isArray(question.options)
          && question.options.includes(question.answer)
          && question.options.some((option) => option !== question.answer)
        ));
      })
    ));
    if (!lesson) throw new Error("No choice-based run is available for negative practice evidence.");
    startLesson(lesson.id);
    const runSkillIds = [...activeLearningRun.skillIds];
    let wrongPracticeCount = 0;
    let guard = 0;
    while (screen === "lesson" && getQuestionPhase(getActiveQuestion()) !== "check" && guard < 250) {
      const question = getActiveQuestion();
      if (isInfoQuestion(question)) {
        continueInfoStep();
      } else {
        const shouldMiss = ["guided", "use"].includes(getQuestionPhase(question));
        const answer = shouldMiss
          ? question.options.find((option) => option !== question.answer)
          : question.answer;
        if (shouldMiss) wrongPracticeCount += 1;
        chooseAnswer(answer);
        checkAnswer();
        nextQuestion();
      }
      guard += 1;
    }
    const missionProbe = {
      kind: "mission",
      prerequisiteSkillIds: runSkillIds,
      assessmentSkillIds: runSkillIds,
      learning: {}
    };
    const saved = JSON.parse(localStorage.getItem("nederurdu-progress-v4"));
    return {
      wrongPracticeCount,
      phase: getQuestionPhase(getActiveQuestion()),
      statuses: runSkillIds.map((skillId) => saved.skillMastery?.[skillId]?.status),
      missingForMission: getMissingPrerequisites(missionProbe)
    };
  });

  expect(result.wrongPracticeCount).toBeGreaterThan(0);
  expect(result.phase).toBe("check");
  expect(result.statuses.every((status) => !["practiced", "secure"].includes(status))).toBe(true);
  expect(result.missingForMission.length).toBe(result.statuses.length);
});

test("one practiced run does not mark an unfinished multi-run lesson practiced", async ({ page }) => {
  await openCleanApp(page);
  const result = await page.evaluate(() => {
    const lesson = window.NEDERURDU_COURSE.lessons.find((candidate) => (
      candidate.learning?.runs?.length > 1
      && buildLearningFirstSession(candidate, candidate.learning.runs[0])
        .some((question) => ["guided", "use"].includes(getQuestionPhase(question)))
    ));
    if (!lesson) throw new Error("No multi-run lesson is available for lesson-level mastery.");
    startLesson(lesson.id);
    const firstRunId = activeLearningRun.id;
    let guard = 0;
    while (screen === "lesson" && guard < 500) {
      const question = getActiveQuestion();
      if (isInfoQuestion(question)) {
        continueInfoStep();
      } else {
        chooseAnswer(question.answer);
        checkAnswer();
        nextQuestion();
      }
      guard += 1;
    }
    const saved = JSON.parse(localStorage.getItem("nederurdu-progress-v4"));
    return {
      totalRunCount: lesson.learning.runs.length,
      lessonStatus: saved.lessonMastery?.[lesson.id]?.status,
      practicedRunIds: saved.lessonRunProgress?.[lesson.id]?.practicedRunIds || [],
      completedRunIds: saved.lessonRunProgress?.[lesson.id]?.completedRunIds || [],
      firstRunId
    };
  });

  expect(result.totalRunCount).toBeGreaterThan(1);
  expect(result.completedRunIds).toContain(result.firstRunId);
  expect(result.practicedRunIds).toContain(result.firstRunId);
  expect(result.lessonStatus).toBe("introduced");
});

test("a Check-only correction cannot create Guided or Use practice evidence", async ({ page }) => {
  await openCleanApp(page);
  const result = await page.evaluate(() => {
    const lesson = window.NEDERURDU_COURSE.lessons.find((candidate) => (
      candidate.learning?.runs?.some((run) => (
        buildLearningFirstSession(candidate, run).some((question) => (
          getQuestionPhase(question) === "check"
          && getQuestionSkillIds(question).length
          && Array.isArray(question.options)
          && question.options.includes(question.answer)
        ))
      ))
    ));
    if (!lesson) throw new Error("No Check question is available for correction-origin coverage.");
    startLesson(lesson.id);
    const rootQuestion = sessionQuestions.find((question) => (
      getQuestionPhase(question) === "check"
      && getQuestionSkillIds(question).length
      && Array.isArray(question.options)
      && question.options.includes(question.answer)
    ));
    const retry = buildCorrectionPair(rootQuestion)[1];
    const skillIds = getQuestionSkillIds(retry);
    sessionQuestions = [retry];
    activeQuestionIndex = 0;
    selectedAnswer = retry.answer;
    checked = false;
    checkAnswer();
    const saved = JSON.parse(localStorage.getItem("nederurdu-progress-v4"));
    return {
      correctionOriginPhase: sessionAnswers[0]?.correctionOriginPhase,
      statuses: skillIds.map((skillId) => saved.skillMastery?.[skillId]?.status)
    };
  });

  expect(result.correctionOriginPhase).toBe("check");
  expect(result.statuses.every((status) => !["practiced", "secure"].includes(status))).toBe(true);
});

test("secure mastery requires 80 percent on the check and all misses corrected", async ({ page }) => {
  await openCleanApp(page);
  const result = await page.evaluate(() => {
    const lesson = window.NEDERURDU_COURSE.lessons.find((candidate) => {
      const firstRun = candidate.learning?.runs?.[0];
      return firstRun
        && buildLearningFirstSession(candidate, firstRun)
          .filter((question) => getQuestionPhase(question) === "check").length >= 5;
    });
    if (!lesson) throw new Error("No normal lesson has a five-item Independent Check.");
    const runLesson = (mode) => {
      startLesson(lesson.id);
      const runId = activeLearningRun.id;
      const runSkillIds = [...activeLearningRun.skillIds];
      const checkQuestions = sessionQuestions.filter((question) => getQuestionPhase(question) === "check");
      const guidedOrUseMiss = sessionQuestions.find((question) => (
        !isInfoQuestion(question)
        && ["guided", "use"].includes(getQuestionPhase(question))
      ));
      sessionAnswers = sessionQuestions
        .filter((question) => !isInfoQuestion(question))
        .map((question) => {
          const isCheck = getQuestionPhase(question) === "check";
          const checkIndex = checkQuestions.findIndex((item) => item.id === question.id);
          const belowThresholdCorrectCount = Math.max(0, Math.ceil(checkQuestions.length * 0.8) - 1);
          const unresolvedGuidedOrUse = mode === "unresolved-required-miss"
            && question.id === guidedOrUseMiss?.id;
          const correct = !unresolvedGuidedOrUse && (
            !isCheck
            || mode === "all-correct"
            || mode === "unresolved-required-miss"
            || (mode === "unresolved-miss"
              ? checkIndex < checkQuestions.length - 1
              : checkIndex < belowThresholdCorrectCount)
          );
          return {
            questionId: question.id,
            prompt: question.prompt,
            answer: question.answer,
            selected: correct ? question.answer : "__wrong__",
            correct,
            phase: getQuestionPhase(question),
            conceptIds: getQuestionConceptIds(question),
            skillIds: getQuestionSkillIds(question)
          };
        });
      correctedCheckQuestionIds = ["unresolved-miss", "unresolved-required-miss"].includes(mode)
        ? new Set()
        : new Set(
          sessionAnswers.filter((answer) => answer.phase === "check" && !answer.correct).map((answer) => answer.questionId)
        );
      completeLesson(lesson);
      const saved = JSON.parse(localStorage.getItem("nederurdu-progress-v4"));
      const checkAnswers = sessionAnswers.filter((answer) => answer.phase === "check");
      return {
        lessonStatus: saved.lessonMastery[lesson.id].status,
        runPracticed: saved.lessonRunProgress[lesson.id].practicedRunIds.includes(runId),
        totalRunCount: lesson.learning.runs.length,
        runSecure: saved.lessonRunProgress[lesson.id].secureRunIds.includes(runId),
        skillStatuses: runSkillIds.map((skillId) => saved.skillMastery[skillId]?.status),
        checkScore: checkAnswers.filter((answer) => answer.correct).length / checkAnswers.length,
        unresolvedMisses: checkAnswers.filter((answer) => !answer.correct).length,
        unresolvedGuidedOrUse: sessionAnswers.filter((answer) => (
          !answer.correct && ["guided", "use"].includes(answer.phase)
        )).length
      };
    };

    const resetLearningState = () => saveProgress({
      ...JSON.parse(localStorage.getItem("nederurdu-progress-v4")),
      lessonMastery: {},
      skillMastery: {},
      lessonRunProgress: {},
      completedLessons: []
    });

    const belowThreshold = runLesson("below-threshold");
    resetLearningState();
    const unresolvedMiss = runLesson("unresolved-miss");
    resetLearningState();
    const unresolvedRequiredMiss = runLesson("unresolved-required-miss");
    resetLearningState();
    const allCorrect = runLesson("all-correct");
    return { belowThreshold, unresolvedMiss, unresolvedRequiredMiss, allCorrect };
  });

  expect(result.belowThreshold.runPracticed).toBe(true);
  expect(result.belowThreshold.lessonStatus).toBe(
    result.belowThreshold.totalRunCount === 1 ? "practiced" : "introduced"
  );
  expect(result.belowThreshold.runSecure).toBe(false);
  expect(result.unresolvedMiss.checkScore).toBeGreaterThanOrEqual(0.8);
  expect(result.unresolvedMiss.unresolvedMisses).toBeGreaterThan(0);
  expect(result.unresolvedMiss.runPracticed).toBe(true);
  expect(result.unresolvedMiss.lessonStatus).toBe(
    result.unresolvedMiss.totalRunCount === 1 ? "practiced" : "introduced"
  );
  expect(result.unresolvedMiss.runSecure).toBe(false);
  expect(result.unresolvedMiss.skillStatuses.every((status) => status !== "secure")).toBe(true);
  expect(result.unresolvedRequiredMiss.checkScore).toBe(1);
  expect(result.unresolvedRequiredMiss.unresolvedGuidedOrUse).toBeGreaterThan(0);
  expect(result.unresolvedRequiredMiss.runPracticed).toBe(true);
  expect(result.unresolvedRequiredMiss.lessonStatus).toBe(
    result.unresolvedRequiredMiss.totalRunCount === 1 ? "practiced" : "introduced"
  );
  expect(result.unresolvedRequiredMiss.runSecure).toBe(false);
  expect(result.unresolvedRequiredMiss.skillStatuses.every((status) => status !== "secure")).toBe(true);
  expect(result.allCorrect.runSecure).toBe(true);
  expect(result.allCorrect.skillStatuses.every((status) => status === "secure")).toBe(true);
});

test("an incomplete Independent Check skill set cannot secure omitted required skills", async ({ page }) => {
  await openCleanApp(page);
  const result = await page.evaluate(() => {
    const lesson = window.NEDERURDU_COURSE.lessons.find((candidate) => (
      candidate.learning?.runs?.some((run) => (run.skillIds || []).length >= 2)
    ));
    if (!lesson) throw new Error("No multi-skill learning run is available.");
    startLesson(lesson.id);
    const runId = activeLearningRun.id;
    const requiredSkillIds = [...activeLearningRun.skillIds];
    const representedSkillId = requiredSkillIds[0];
    const omittedSkillIds = requiredSkillIds.slice(1);
    const saved = JSON.parse(localStorage.getItem("nederurdu-progress-v4") || "{}");
    saveProgress({
      ...saved,
      skillMastery: Object.fromEntries(requiredSkillIds.map((skillId) => [
        skillId,
        { status: "practiced", lessonId: lesson.id }
      ]))
    });
    sessionQuestions = Array.from({ length: 4 }, (_, index) => ({
      id: `coverage-probe-${index + 1}`,
      semanticKey: `coverage-probe:${index + 1}`,
      type: "meaning",
      phase: "check",
      prompt: "probe",
      answer: "درست",
      options: ["درست", "غلط"],
      conceptIds: [],
      skillIds: [representedSkillId]
    }));
    sessionAnswers = sessionQuestions.map((question) => ({
      questionId: question.id,
      prompt: question.prompt,
      answer: question.answer,
      selected: question.answer,
      correct: true,
      phase: "check",
      conceptIds: [],
      skillIds: [representedSkillId]
    }));
    correctedCheckQuestionIds = new Set();
    completeLesson(lesson);
    const after = JSON.parse(localStorage.getItem("nederurdu-progress-v4"));
    return {
      runSecure: after.lessonRunProgress?.[lesson.id]?.secureRunIds?.includes(runId),
      lessonStatus: after.lessonMastery?.[lesson.id]?.status,
      runPracticed: after.lessonRunProgress?.[lesson.id]?.practicedRunIds?.includes(runId),
      totalRunCount: lesson.learning.runs.length,
      omittedStatuses: omittedSkillIds.map((skillId) => after.skillMastery?.[skillId]?.status)
    };
  });

  expect(result.runSecure).toBe(false);
  expect(result.runPracticed).toBe(true);
  expect(result.lessonStatus).toBe(result.totalRunCount === 1 ? "practiced" : "introduced");
  expect(result.omittedStatuses.every((status) => status === "practiced")).toBe(true);
});

test("answer streak responds to learning progress", async ({ page }) => {
  await openCleanApp(page);

  await page.evaluate(() => window.startLesson("a0-letters-1"));
  await page.evaluate(() => {
    let guard = 0;
    while (guard < 20) {
      const question = getActiveQuestion();
      if (isInfoQuestion(question)) {
        continueInfoStep();
      } else {
        chooseAnswer(question.answer);
        checkAnswer();
        if (document.querySelector(".quiz-combo")) break;
        nextQuestion();
      }
      guard += 1;
    }
  });

  await expect(page.locator(".quiz-combo b")).toHaveText("2");
});

test("bottom navigation and header settings open without the progress page", async ({ page }) => {
  await openCleanApp(page);

  await page.locator('.bottom-nav [data-action="practice"]').click();
  await expect(page.locator(".practice-screen")).toBeVisible();
  await expect(page.locator(".review-hub-grid")).toBeVisible();
  await settle(page);
  await page.locator('[data-action="settings"]').click();
  await expect(page.locator(".settings-panel")).toBeVisible();
  await expect(page.locator('.settings-panel [data-action="letters"]')).toBeVisible();
  await expect(page.locator('.settings-panel [data-action="progress"]')).toHaveCount(0);
  await expect(page.locator('.settings-panel [data-action="review"][data-review-kind="today"]')).toBeVisible();
  await expect(page.locator('.settings-panel [data-action="review"][data-review-kind="old"]')).toBeVisible();
  await expect(page.locator("body")).not.toContainText("آپ کی پیش رفت");
  await page.locator('.bottom-nav [data-action="home"]').click();
  await expect(page.locator(".learn-screen")).toBeVisible();
});

test("beginner settings persist and pronunciation hints render for core words", async ({ page }) => {
  await openCleanApp(page);

  await page.locator('[data-action="settings"]').click();
  await expect(page.locator('[data-setting="largeText"]')).toBeVisible();
  await page.locator('[data-setting="largeText"]').click();
  await expect(page.locator("body")).toHaveClass(/large-text/);

  await page.evaluate(() => {
    startLesson("a0-letters-1");
    activeQuestionIndex = sessionQuestions.findIndex((question) => question.concept?.dutch === "c");
    render();
  });
  // A letter card shows the letter's Dutch name in Urdu script.
  const letterCard = page.locator(".learning-teaching-card").filter({ hasText: "حرف c" });
  await expect(letterCard).toBeVisible();
  await expect(letterCard.locator(".teaching-pronunciation")).toContainText("سے");

  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), STORAGE_KEY);
  expect(stored.settings.largeText).toBe(true);
});

test("slow audio setting lowers the device voice rate for unrecorded text", async ({ page }) => {
  await openCleanApp(page);

  const rate = await page.evaluate(() => {
    window.__spokenRate = 0;
    const originalSpeak = window.speechSynthesis.speak.bind(window.speechSynthesis);
    window.speechSynthesis.speak = (utterance) => {
      window.__spokenRate = utterance.rate;
      window.speechSynthesis.speak = originalSpeak;
    };
    window.speakDutch("appeltaart");
    return window.__spokenRate;
  });
  expect(rate).toBeGreaterThan(0);
  expect(rate).toBeLessThan(0.88);
});

test("natural speech prefers an enhanced local Netherlands voice", async ({ page }) => {
  await openCleanApp(page);

  const voice = await page.evaluate(() => window.selectPreferredDutchVoice([
    { name: "Generic Dutch", lang: "nl-BE", localService: true },
    { name: "Cloud Neural Dutch", lang: "nl-NL", localService: false },
    { name: "Xander Enhanced", lang: "nl-NL", localService: true }
  ]));

  expect(voice.name).toBe("Xander Enhanced");
});

test("native speech receives cleaned text and tuned pacing for unrecorded text", async ({ page }) => {
  await openCleanApp(page);

  const spoken = await page.evaluate(() => {
    window.__nativeSpeech = null;
    window.NederUrduTts = {
      speakNatural(text, rate, pitch) {
        window.__nativeSpeech = { text, rate, pitch };
        return true;
      }
    };
    window.speakDutch("Hoi | hoe gaat het met de appeltaart?");
    return window.__nativeSpeech;
  });

  expect(spoken.text).toBe("Hoi, hoe gaat het met de appeltaart?");
  expect(spoken.rate).toBeGreaterThanOrEqual(0.7);
  expect(spoken.rate).toBeLessThan(0.9);
  expect(spoken.pitch).toBeCloseTo(0.98, 2);
});

// Records clip playback instead of making sound. `outcome` decides how play() settles.
async function stubSpeechPlayback(page, outcome = "play") {
  await page.evaluate((outcome) => {
    window.__clipPlays = [];
    window.__deviceSpeech = [];
    HTMLMediaElement.prototype.play = function play() {
      window.__clipPlays.push(new URL(this.src).pathname.replace(/^\//, ""));
      if (outcome === "play") return Promise.resolve();
      const error = new Error("unsupported");
      error.name = "NotSupportedError";
      return Promise.reject(error);
    };
    window.speechSynthesis.speak = (utterance) => window.__deviceSpeech.push(utterance.text);
  }, outcome);
}

test("speech plays the recorded pim clip at the learner's speed", async ({ page }) => {
  await openCleanApp(page);
  await stubSpeechPlayback(page);

  const result = await page.evaluate(() => {
    const [id, regularMs, slowMs] = window.NEDERURDU_AUDIO.clips.a;
    return {
      id,
      regularMs,
      slowMs,
      slowDuration: window.speakDutch("a"),
      regularDuration: window.speakDutch("a", false, true),
      plays: window.__clipPlays,
      device: window.__deviceSpeech
    };
  });

  expect(result.plays).toEqual([`audio/nl/${result.id}-slow.ogg`, `audio/nl/${result.id}.ogg`]);
  expect(result.slowDuration).toBe(result.slowMs);
  expect(result.regularDuration).toBe(result.regularMs);
  expect(result.slowMs).toBeGreaterThan(result.regularMs);
  expect(result.device).toEqual([]);
});

test("a lesson speak button plays the clip for its own text", async ({ page }) => {
  await openCleanApp(page);
  await page.evaluate(() => startLesson("a0-letters-1"));
  await stubSpeechPlayback(page);

  const button = page.locator('[data-action="speak"]').first();
  const text = await button.getAttribute("data-speak");
  await button.click();

  const expected = await page.evaluate((text) => {
    const clip = window.NEDERURDU_AUDIO.clips[normalizeDutchSpeechText(text)];
    return clip && clip[0];
  }, text);
  expect(expected, `no recorded clip for "${text}"`).toBeTruthy();
  await expect.poll(() => page.evaluate(() => window.__clipPlays)).toEqual([expect.stringMatching(new RegExp(`^audio/nl/${expected}(-slow)?\\.ogg$`))]);
});

test("a clip that cannot play falls back to the device voice", async ({ page }) => {
  await openCleanApp(page);
  await stubSpeechPlayback(page, "fail");

  await page.evaluate(() => window.speakDutch("a"));

  await expect.poll(() => page.evaluate(() => window.__deviceSpeech)).toEqual(["a"]);
});

test("recorded clips are served as Opus audio", async ({ page }) => {
  await openCleanApp(page);

  const responses = await page.evaluate(async () => {
    const ids = Object.values(window.NEDERURDU_AUDIO.clips).map(([id]) => id);
    const sample = [ids[0], ids[Math.floor(ids.length / 2)], ids[ids.length - 1]];
    return Promise.all(sample.flatMap((id) => [`audio/nl/${id}.ogg`, `audio/nl/${id}-slow.ogg`]).map(async (src) => {
      const response = await fetch(src);
      const bytes = new Uint8Array(await response.arrayBuffer());
      return { src, status: response.status, type: response.headers.get("content-type"), magic: String.fromCharCode(...bytes.slice(0, 4)), size: bytes.length };
    }));
  });

  for (const response of responses) {
    expect(response, response.src).toMatchObject({ status: 200, type: "audio/ogg", magic: "OggS" });
    expect(response.size, response.src).toBeGreaterThan(1000);
  }
});

test("securing every run marks its lesson complete on the path", async ({ page }) => {
  await openCleanApp(page);

  const result = await page.evaluate(() => {
    const lesson = window.NEDERURDU_COURSE.lessons[0];
    for (const run of lesson.learning.runs) {
      activeLessonId = lesson.id;
      activeLearningRun = run;
      sessionQuestions = buildLearningFirstSession(lesson, run);
      correctedCheckQuestionIds = new Set();
      sessionAnswers = sessionQuestions
        .filter((question) => !isInfoQuestion(question))
        .map((question) => ({
          questionId: question.id,
          prompt: question.prompt,
          answer: question.answer,
          selected: question.answer,
          correct: true,
          phase: getQuestionPhase(question),
          conceptIds: getQuestionConceptIds(question),
          skillIds: getQuestionSkillIds(question)
        }));
      completeLesson(lesson);
    }
    const saved = JSON.parse(localStorage.getItem("nederurdu-progress-v4"));
    return {
      id: lesson.id,
      completed: saved.completedLessons.includes(lesson.id),
      mastery: saved.lessonMastery[lesson.id].status
    };
  });
  await expect(page.locator(".complete-screen")).toBeVisible();
  await page.locator('[data-action="home"]').first().click();
  await page.locator('.bottom-nav [data-action="journey"]').click();
  await expect(page.locator(`.map-node[data-lesson="${result.id}"]`)).toHaveAttribute("data-status", /secure|done/);
  const completed = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).completedLessons, STORAGE_KEY);
  expect(completed).toContain(result.id);
  expect(result.completed).toBe(true);
  expect(result.mastery).toBe("secure");
});

test("completing a non-final run can start the next incomplete run directly", async ({ page }) => {
  await openCleanApp(page);

  const firstCompletion = await page.evaluate(() => {
    const lesson = window.NEDERURDU_COURSE.lessons.find((item) => item.learning?.runs?.length > 1);
    startLesson(lesson.id);
    const firstRunId = activeLearningRun.id;
    const expectedNextRunId = lesson.learning.runs.find((run) => run.id !== firstRunId).id;
    sessionAnswers = sessionQuestions
      .filter((question) => !isInfoQuestion(question))
      .map((question) => ({
        questionId: question.id,
        prompt: question.prompt,
        answer: question.answer,
        selected: question.answer,
        correct: true,
        phase: getQuestionPhase(question),
        conceptIds: getQuestionConceptIds(question),
        skillIds: getQuestionSkillIds(question)
      }));
    correctedCheckQuestionIds = new Set();
    completeLesson(lesson);
    const saved = JSON.parse(localStorage.getItem("nederurdu-progress-v4"));
    return {
      lessonId: lesson.id,
      firstRunId,
      expectedNextRunId,
      completedRunIds: saved.lessonRunProgress[lesson.id].completedRunIds,
      lessonCompleted: saved.completedLessons.includes(lesson.id)
    };
  });

  expect(firstCompletion.completedRunIds).toContain(firstCompletion.firstRunId);
  expect(firstCompletion.lessonCompleted).toBe(false);
  await expect(page.locator(".complete-screen")).toBeVisible();
  await expect(page.locator('[data-action="start"]')).toHaveText("اگلا سیکھنے والا حصہ");
  await page.locator('[data-action="start"]').click();

  await expect(page.locator(".quiz-screen")).toBeVisible();
  await expect(page.locator(".learning-phase-step.phase-learn.active")).toBeVisible();
  const nextRun = await page.evaluate(() => ({
    id: activeLearningRun.id,
    phase: getQuestionPhase(getActiveQuestion())
  }));
  expect(nextRun.id).toBe(firstCompletion.expectedNextRunId);
  expect(nextRun.id).not.toBe(firstCompletion.firstRunId);
  expect(nextRun.phase).toBe("learn");
});

test("matching pairs enable Check after every pair is matched", async ({ page }) => {
  await openCleanApp(page);
  await page.evaluate(() => {
    window.NEDERURDU_CHAPTERS[0].lessons.push({
      id: "test-match-pairs",
      unit: "دہرائی",
      title: "جوڑے",
      description: "",
      xp: 0,
      questions: [{
        type: "match-pairs",
        label: "صحیح جوڑے ملائیں",
        prompt: "جوڑے",
        answer: "matched",
        explain: "",
        pairs: [
          { id: "one", left: "huis", right: "گھر" },
          { id: "two", left: "boek", right: "کتاب" }
        ]
      }]
    });
    window.startLesson("test-match-pairs");
  });

  const checkButton = page.locator('[data-action="check"]');
  await expect(checkButton).toBeDisabled();
  await page.locator('[data-action="match-pair"][data-match-id="one"][data-match-side="left"]').click();
  await page.locator('[data-action="match-pair"][data-match-id="one"][data-match-side="right"]').click();
  await page.locator('[data-action="match-pair"][data-match-id="two"][data-match-side="left"]').click();
  await page.locator('[data-action="match-pair"][data-match-id="two"][data-match-side="right"]').click();
  await expect(checkButton).toBeEnabled();
});

test("course bank has stable IDs, valid answers, and visual mappings without fixed quotas", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const lessons = window.NEDERURDU_CHAPTERS.flatMap((chapter) => chapter.lessons);
    const normalLessons = window.NEDERURDU_COURSE.lessons;
    const allowedTypes = new Set([
      "meaning", "reverse", "image-choice", "listen-choice",
      "situation", "uitleg", "fill-gap", "build", "match-pairs",
      "document-choice", "sequence", "short-input", "speak-repeat", "role-play"
    ]);
    const ids = lessons.map((lesson) => lesson.id);
    const invalidAnswers = [];
    const invalidTypes = [];
    const emptyLessons = [];
    const duplicateQuestionIds = [];
    const missingVisualIds = [];
    const invalidImageVisuals = [];
    const invalidFillGaps = [];
    const invalidFillVisuals = [];
    const unsafeImageChoices = [];
    const activeAliasFailures = [];
    const retiredIsolationFailures = [];
    const retiredActiveOverlaps = [];
    const unknownRunExerciseIds = [];
    const forbiddenWording = [
      "نفی والا لفظ",
      "de/het والا چھوٹا لفظ",
      "اشارہ والا لفظ",
      "تم بے تکلف",
      "آپ ادب والا",
      "learner"
    ];
    const courseText = JSON.stringify(window.NEDERURDU_CHAPTERS);
    const getExercises = (lesson) => lesson.exercises || lesson.questions || [];

    const visuals = window.NEDERURDU_WORD_VISUALS;
    const getVisualId = (visual) => visual.id || String(visual.src || "").split("/").pop().replace(/\.[^.]+$/, "");
    const visualIdSet = new Set(visuals.map(getVisualId));
    const normalize = (value) => String(value || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
    const visualMatchesAnswer = (visualId, answer) => {
      const visual = visuals.find((item) => getVisualId(item) === visualId);
      if (!visual) return false;
      const answerTerm = normalize(answer);
      const answerNoArticle = answerTerm.replace(/^(de|het|een|geen)\s+/, "");
      return [getVisualId(visual), visual.canonicalTerm, ...(visual.dutchTerms || [])]
        .map(normalize)
        .some((term) => term === answerTerm || term === answerNoArticle || term === `getal ${answerTerm}`);
    };

    for (const lesson of normalLessons) {
      if (!Array.isArray(lesson.exercises) || lesson.questions !== lesson.exercises) {
        activeAliasFailures.push(lesson.id);
      }
      const activeIds = new Set((lesson.exercises || []).map((question) => question.id));
      for (const question of lesson.legacyQuestions || []) {
        if (
          question.retiredCompatibility !== true
          || question.adaptiveReviewEligible !== false
          || question.runId
        ) {
          retiredIsolationFailures.push(`${lesson.id}:${question.legacyId || question.id}`);
        }
        if (activeIds.has(question.id)) {
          retiredActiveOverlaps.push(`${lesson.id}:${question.id}`);
        }
      }
      for (const run of lesson.learning?.runs || []) {
        const phases = run.phases || {};
        const selectedIds = [
          ...(phases.understand?.exerciseIds || []),
          ...(phases.guidedPractice?.exerciseIds || phases.guided?.exerciseIds || []),
          ...(phases.use?.exerciseIds || []),
          ...(phases.independentCheck?.exerciseIds || phases.check?.exerciseIds || [])
        ];
        for (const exerciseId of selectedIds) {
          if (!activeIds.has(exerciseId)) unknownRunExerciseIds.push(`${lesson.id}:${exerciseId}`);
        }
      }
    }

    for (const lesson of lessons) {
      const questions = getExercises(lesson);
      if (!questions.length) emptyLessons.push(lesson.id);
      const questionIds = questions.map((question) => question.id);
      if (new Set(questionIds).size !== questionIds.length) duplicateQuestionIds.push(lesson.id);
      for (const question of questions) {
        if (!allowedTypes.has(question.type)) invalidTypes.push(`${lesson.id}:${question.type}`);
        if (question.options && !question.options.includes(question.answer)) {
          invalidAnswers.push(`${lesson.id}:${question.prompt}`);
        }
        if (question.type === "image-choice" && (!question.visualId || !visualIdSet.has(question.visualId))) missingVisualIds.push(question.id);
        if (question.type === "image-choice" && question.visualId && !visualMatchesAnswer(question.visualId, question.answer)) invalidImageVisuals.push(question.id);
        if (question.type === "image-choice" && (/[,?!]/.test(question.answer) || String(question.answer).trim().split(/\s+/).length > 3)) {
          unsafeImageChoices.push(question.id);
        }
        if (question.type === "fill-gap") {
          const blankCount = (String(question.prompt || "").match(/___/g) || []).length;
          const badOption = (question.options || []).some((option) => !option || option === "___" || /\s|,/.test(option));
          if (
            blankCount !== 1
            || String(question.prompt || "").trim() === "___"
            || !question.options?.includes(question.answer)
            || question.options.length < 3
            || badOption
            || !question.speak
            || String(question.speak).includes("___")
          ) {
            invalidFillGaps.push(question.id);
          }
          if (question.visualId) {
            if (!visualMatchesAnswer(question.visualId, question.answer)) invalidFillVisuals.push(question.id);
          }
        }
      }
    }

    const visualIds = visuals.map(getVisualId);
    const allTerms = visuals.flatMap((visual) => visual.dutchTerms.map((term) => term.toLowerCase()));

    return {
      lessonCount: lessons.length,
      questionCount: lessons.reduce((total, lesson) => total + getExercises(lesson).length, 0),
      duplicateIds: ids.filter((id, index) => ids.indexOf(id) !== index),
      duplicateQuestionIds,
      invalidAnswers,
      invalidTypes,
      emptyLessons,
      visualCount: visuals.length,
      duplicateVisualIds: visualIds.filter((id, index) => visualIds.indexOf(id) !== index),
      duplicateVisualTerms: allTerms.filter((term, index) => allTerms.indexOf(term) !== index),
      missingVisualIds,
      invalidImageVisuals,
      invalidFillGaps,
      invalidFillVisuals,
      unsafeImageChoices,
      activeAliasFailures,
      retiredIsolationFailures,
      retiredActiveOverlaps,
      unknownRunExerciseIds,
      invalidVisualRecords: visuals.filter((visual) => !getVisualId(visual) || !visual.src || !(visual.altUrdu || visual.alt) || !(visual.canonicalTerm || visual.terms?.[0]) || !(visual.concept || visual.terms?.length) || !(visual.kind || visual.src)).map(getVisualId),
      forbiddenWording: forbiddenWording.filter((phrase) => courseText.includes(phrase))
    };
  });

  expect(audit.lessonCount).toBeGreaterThan(0);
  expect(audit.questionCount).toBeGreaterThan(0);
  expect(audit.visualCount).toBeGreaterThan(0);
  for (const field of [
    "duplicateIds", "duplicateQuestionIds", "invalidAnswers", "invalidTypes",
    "emptyLessons", "duplicateVisualIds", "duplicateVisualTerms", "missingVisualIds",
    "invalidImageVisuals", "invalidFillGaps", "invalidFillVisuals",
    "unsafeImageChoices", "invalidVisualRecords", "forbiddenWording",
    "activeAliasFailures", "retiredIsolationFailures", "retiredActiveOverlaps",
    "unknownRunExerciseIds"
  ]) {
    expect(audit[field], field).toEqual([]);
  }
});

test("every word visual loads as a 240px Pim SVG without fallbacks", async ({ page }) => {
  await openCleanApp(page);

  const audit = await page.evaluate(async () => {
    const visuals = window.NEDERURDU_WORD_VISUALS;
    const results = await Promise.all(visuals.map((visual) => new Promise((resolve) => {
      const image = new Image();
      image.onload = () => resolve({
        id: visual.id,
        src: visual.src,
        width: image.naturalWidth,
        height: image.naturalHeight,
        loaded: true
      });
      image.onerror = () => resolve({ id: visual.id, src: visual.src, loaded: false });
      image.src = visual.src;
    })));

    return {
      pending: window.NEDERURDU_PENDING_VISUAL_IDS,
      invalid: results.filter((visual) => (
        !visual.loaded
        || !visual.src.endsWith(".svg")
        || visual.width !== 240
        || visual.height !== 240
      ))
    };
  });

  expect(audit).toEqual({ pending: [], invalid: [] });
});

test("A0 learning runs respect the small-target cap and retain explicit media", async ({ page }) => {
  await openCleanApp(page);

  const audit = await page.evaluate(() => {
    const a0 = window.NEDERURDU_CHAPTERS.find((chapter) => chapter.id === "a0");
    const knownConceptIds = new Set(window.NEDERURDU_COURSE.concepts.map((concept) => concept.id));
    const normalLessons = a0.lessons.filter((lesson) => lesson.kind !== "mission");
    return {
      a0Count: a0.lessons.length,
      order: a0.lessons.map((lesson) => lesson.id),
      lessons: normalLessons.map((lesson) => {
        const id = lesson.id;
        const questions = lesson.exercises || lesson.questions || [];
        return {
          id,
          structuredConcepts: Array.isArray(lesson.conceptIds)
            && lesson.conceptIds.length > 0
            && lesson.conceptIds.every((conceptId) => knownConceptIds.has(conceptId)),
          runs: lesson.learning.runs.map((run) => {
            const generated = buildLearningFirstSession(lesson, run);
            return {
              newConceptCount: run.newConceptIds.length,
              hasPattern: Boolean(run.patternId),
              phases: [...new Set(generated.map(getQuestionPhase))],
              checkCount: generated.filter((question) => getQuestionPhase(question) === "check").length
            };
          }),
          missingImageIds: questions
            .filter((question) => question.type === "image-choice" && !question.visualId)
            .map((question) => question.id),
          unsafeImageChoices: questions
            .filter((question) => question.type === "image-choice" && (/[,?!]/.test(question.answer) || String(question.answer).trim().split(/\s+/).length > 3))
            .map((question) => question.id),
          missingAudio: questions
            .filter((question) => question.type === "listen-choice" && !question.speak)
            .map((question) => question.id)
        };
      })
    };
  });

  expect(audit.order[0]).toBe("a0-letters-1");
  for (const lesson of audit.lessons) {
    expect(lesson.structuredConcepts, lesson.id).toBe(true);
    expect(lesson.missingImageIds, lesson.id).toEqual([]);
    expect(lesson.unsafeImageChoices, lesson.id).toEqual([]);
    expect(lesson.missingAudio, lesson.id).toEqual([]);
    expect(lesson.runs.length, lesson.id).toBeGreaterThan(0);
    for (const run of lesson.runs) {
      expect(run.newConceptCount, lesson.id).toBeLessThanOrEqual(run.hasPattern ? 3 : 4);
      expect(run.phases, lesson.id).toEqual(["learn", "understand", "guided", "use", "check"]);
      expect(run.checkCount, lesson.id).toBeGreaterThanOrEqual(4);
      expect(run.checkCount, lesson.id).toBeLessThanOrEqual(6);
    }
  }
});

test("all review modes accept new A0 daily lesson IDs", async ({ page }) => {
  test.setTimeout(60_000);
  await openCleanApp(page, {
    completedLessons: ["a0-greetings-courtesy", "a0-understanding-help"],
    lastLessonId: "a0-understanding-help",
    mistakes: [{
      lessonId: "a0-greetings-courtesy",
      questionId: "a0-greetings-courtesy-meaning-02",
      prompt: "hallo",
      answer: "سلام"
    }]
  });
  await setLessonSkillStatus(page, ["a0-greetings-courtesy", "a0-understanding-help"]);

  await page.locator('.bottom-nav [data-action="practice"]').click();
  await page.locator('[data-action="review"][data-review-kind="mistakes"]').click();
  await expect(page.locator(".quiz-screen")).toBeVisible();
  await expect(page.locator(".quiz-progress")).toHaveAttribute("aria-label", /پیش رفت|فیصد|مرحلہ|%/);
  await expect(page.locator(".quiz-progress")).not.toHaveAttribute("aria-label", /\d+\s+از\s+\d+/);
  await expect(page.locator(".quiz-count")).toHaveCount(0);

  await page.locator('[data-action="home"]').first().click();
  await expect(page.locator(".learn-screen")).toBeVisible();
  await page.locator('[data-action="settings"]').click();
  await expect(page.locator(".settings-panel")).toBeVisible();
  await page.locator('[data-action="review"][data-review-kind="today"]').click();
  await expect(page.locator(".learning-phase-header")).toBeVisible();

  await page.locator('[data-action="home"]').first().click();
  await expect(page.locator(".learn-screen")).toBeVisible();
  await page.locator('[data-action="settings"]').click();
  await expect(page.locator(".settings-panel")).toBeVisible();
  await page.locator('[data-action="review"][data-review-kind="old"]').click();
  await expect(page.locator(".learning-phase-header")).toBeVisible();
});

test("A1 practical lessons use capped learning runs with complete phases", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const a1 = window.NEDERURDU_CHAPTERS.find((chapter) => chapter.id === "a1");
    const ids = [
      "a1-details-forms", "a1-people-family-articles", "a1-daily-routine",
      "a1-plans-invitations", "a1-house-food-plurals", "a1-cafe-ordering",
      "a1-public-transport", "a1-health-appointments", "a1-work-school-messages"
    ];
    return {
      count: a1.lessons.length,
      duplicatedPathLessons: a1.subchapters.flatMap((subchapter) => subchapter.lessonIds)
        .filter((id, index, all) => all.indexOf(id) !== index),
      lessons: ids.map((id) => {
        const lesson = a1.lessons.find((item) => item.id === id);
        const questions = lesson.exercises || lesson.questions || [];
        return {
          id,
          runs: lesson.learning.runs.map((run) => {
            const generated = buildLearningFirstSession(lesson, run);
            return {
              newConceptCount: run.newConceptIds.length,
              phases: [...new Set(generated.map(getQuestionPhase))],
              checkCount: generated.filter((question) => getQuestionPhase(question) === "check").length
            };
          }),
          missingVisualIds: questions.filter((question) => question.type === "image-choice" && !question.visualId).map((question) => question.id),
          unsafeImageChoices: questions
            .filter((question) => question.type === "image-choice" && (/[,?!]/.test(question.answer) || String(question.answer).trim().split(/\s+/).length > 3))
            .map((question) => question.id),
          missingAudio: questions.filter((question) => question.type === "listen-choice" && !question.speak).map((question) => question.id)
        };
      })
    };
  });

  expect(audit.duplicatedPathLessons).toEqual([]);
  for (const lesson of audit.lessons) {
    expect(lesson.missingVisualIds, lesson.id).toEqual([]);
    expect(lesson.unsafeImageChoices, lesson.id).toEqual([]);
    expect(lesson.missingAudio, lesson.id).toEqual([]);
    expect(lesson.runs.length, lesson.id).toBeGreaterThan(0);
    for (const run of lesson.runs) {
      expect(run.newConceptCount, lesson.id).toBeLessThanOrEqual(5);
      expect(run.phases, lesson.id).toEqual(["learn", "understand", "guided", "use", "check"]);
      expect(run.checkCount, lesson.id).toBeGreaterThanOrEqual(4);
      expect(run.checkCount, lesson.id).toBeLessThanOrEqual(6);
    }
  }
});

test("A1 Unit 1 selected Use exercises carry authored scenario provenance", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-personal-info");
    const lessons = (unit?.lessonIds || [])
      .map((lessonId) => course.lessons.find((candidate) => candidate.id === lessonId))
      .filter(Boolean);
    return {
      unitId: unit?.id || "",
      lessonIds: lessons.map((lesson) => lesson.id),
      lessons: lessons.map((lesson) => {
        const byId = new Map((lesson.exercises || []).map((question) => [question.id, question]));
        const selectedUse = lesson.learning.runs.flatMap((run) => (
          (run.phases?.use?.exerciseIds || []).map((id) => byId.get(id)).filter(Boolean)
        )).filter((question) => question.scored !== false && !isInfoQuestion(question));
        return {
          id: lesson.id,
          selectedUseCount: selectedUse.length,
          invalidSources: selectedUse.filter((question) => (
            !/^a1-authored:[a-z0-9][a-z0-9:-]*$/i.test(String(question.scenarioSource || ""))
          )).map((question) => ({ id: question.id, scenarioSource: question.scenarioSource || "" }))
        };
      })
    };
  });

  expect(audit.unitId).toBe("a1-personal-info");
  expect(audit.lessonIds).toEqual(["a1-details-forms"]);
  for (const lesson of audit.lessons) {
    expect(lesson.selectedUseCount, lesson.id).toBeGreaterThan(0);
    expect(lesson.invalidSources, lesson.id).toEqual([]);
  }
});

test("A1 Unit 1 patterns teach complete reusable sentences instead of fragments", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-personal-info");
    const lessons = (unit?.lessonIds || [])
      .map((lessonId) => course.lessons.find((candidate) => candidate.id === lessonId))
      .filter(Boolean);
    const normalize = (value) => String(value || "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9\u0600-\u06ff]+/g, " ")
      .trim()
      .replace(/\s+/g, " ");
    const dutchTokens = (value) => (
      String(value || "").match(/[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'-]*/g) || []
    );
    return lessons.map((lesson) => {
      const pattern = course.patterns.find((candidate) => candidate.id === lesson.pattern?.id);
      const firstRun = lesson.learning.runs.find((run) => run.patternId === pattern?.id);
      const modelTokens = dutchTokens(pattern?.modelDutch);
      const completeTwoWordPredicate = modelTokens.length === 2
        && /^(?:regent|sneeuwt|waait|werkt|slaapt|komt|gaat|woont|begint|stopt)$/i.test(modelTokens[1]);
      const teachingValues = [
        pattern?.explanationUrdu,
        pattern?.contrastUrdu,
        pattern?.commonMistakeUrdu
      ].map(normalize);
      return {
        lessonId: lesson.id,
        patternId: pattern?.id || "",
        ownedModel: Boolean(pattern?.modelConceptId && lesson.conceptIds.includes(pattern.modelConceptId)),
        completeModel: modelTokens.length >= 3 || completeTwoWordPredicate,
        highlightVisible: dutchTokens(pattern?.highlight).every((token) => (
          dutchTokens(pattern?.modelDutch).map((item) => normalize(item)).includes(normalize(token))
        )),
        completeTeaching: [
          pattern?.titleUrdu,
          pattern?.modelUrdu,
          pattern?.explanationUrdu,
          pattern?.contrastUrdu,
          pattern?.commonMistakeUrdu
        ].every((value) => /[\u0600-\u06ff]/u.test(String(value || ""))),
        distinctTeaching: new Set(teachingValues).size === teachingValues.length
          && teachingValues.every(Boolean),
        selectedInRun: Boolean(firstRun),
        teachingBlockSelected: Boolean(firstRun?.teachingBlocks?.some((block) => (
          block.type === "pattern" && block.patternId === pattern.id
        )))
      };
    });
  });

  expect(audit.map((item) => item.lessonId)).toEqual(["a1-details-forms"]);
  for (const pattern of audit) {
    expect(pattern.patternId, pattern.lessonId).not.toBe("");
    expect(pattern.ownedModel, pattern.lessonId).toBe(true);
    expect(pattern.completeModel, pattern.lessonId).toBe(true);
    expect(pattern.highlightVisible, pattern.lessonId).toBe(true);
    expect(pattern.completeTeaching, pattern.lessonId).toBe(true);
    expect(pattern.distinctTeaching, pattern.lessonId).toBe(true);
    expect(pattern.selectedInRun, pattern.lessonId).toBe(true);
    expect(pattern.teachingBlockSelected, pattern.lessonId).toBe(true);
  }
});

test("A1 Unit 1 teaches document reading in Understand before any new Check format", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-personal-info");
    const lessons = (unit?.lessonIds || [])
      .map((lessonId) => course.lessons.find((candidate) => candidate.id === lessonId))
      .filter(Boolean);
    const selectedDocuments = [];
    const runFormatFailures = [];
    const practicedTypes = new Set();
    for (const lesson of lessons) {
      const byId = new Map((lesson.exercises || []).map((question) => [question.id, question]));
      for (const run of lesson.learning.runs) {
        const phases = run.phases || {};
        const understand = (phases.understand?.exerciseIds || []).map((id) => byId.get(id)).filter(Boolean);
        const guided = (phases.guidedPractice?.exerciseIds || phases.guided?.exerciseIds || [])
          .map((id) => byId.get(id)).filter(Boolean);
        const use = (phases.use?.exerciseIds || []).map((id) => byId.get(id)).filter(Boolean);
        const check = (phases.independentCheck?.exerciseIds || phases.check?.exerciseIds || [])
          .map((id) => byId.get(id)).filter(Boolean);
        const earlierTypes = new Set([...understand, ...guided, ...use].map((question) => question.type));
        for (const question of [...understand, ...guided, ...use]) practicedTypes.add(question.type);
        const newCheckTypes = [...new Set(
          check.filter((question) => !earlierTypes.has(question.type)).map((question) => question.type)
        )];
        if (newCheckTypes.length) {
          runFormatFailures.push({ lessonId: lesson.id, runId: run.id, newCheckTypes });
        }
        for (const question of understand.filter((candidate) => candidate.type === "document-choice")) {
          const document = question.document || {};
          const rows = document.rows || [];
          const lines = [
            ...(document.lines || []),
            ...(document.paragraphs || []),
            document.body,
            document.text
          ].filter(Boolean);
          const text = [
            document.title,
            ...rows.flatMap((row) => [row.label, row.value]),
            ...lines
          ].filter(Boolean).join(" ");
          selectedDocuments.push({
            lessonId: lesson.id,
            id: question.id,
            phase: question.phase,
            owned: Boolean(question.conceptIds?.length && question.skillIds?.length),
            kind: document.documentKind || document.kind || question.documentKind || "",
            informationUnits: rows.length + lines.length,
            dutchWords: text.match(/[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'-]*/g)?.length || 0
          });
        }
      }
    }
    const mission = (unit?.missionIds || [])
      .map((missionId) => course.missions.find((candidate) => candidate.id === missionId))
      .find(Boolean);
    const missionFormatFailures = (mission?.variants || []).flatMap((variant) => {
      const useTypes = new Set(
        variant.questions.filter((question) => question.phase === "use").map((question) => question.type)
      );
      return [...new Set(
        variant.questions
          .filter((question) => question.phase === "independent-check")
          .filter((question) => !useTypes.has(question.type) && !practicedTypes.has(question.type))
          .map((question) => question.type)
      )].map((type) => ({ variantId: variant.id, type }));
    });
    return { selectedDocuments, runFormatFailures, missionFormatFailures };
  });

  expect(audit.selectedDocuments.length).toBeGreaterThan(0);
  for (const document of audit.selectedDocuments) {
    expect(document.phase, document.id).toBe("understand");
    expect(document.owned, document.id).toBe(true);
    expect(document.kind, document.id).not.toBe("");
    expect(document.informationUnits, document.id).toBeGreaterThanOrEqual(2);
    expect(document.dutchWords, document.id).toBeGreaterThanOrEqual(4);
  }
  expect(audit.runFormatFailures).toEqual([]);
  expect(audit.missionFormatFailures).toEqual([]);
});

test("A1 Unit 1 uses genuine A0 prerequisites and fully covered mission skills", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const chapter = course.chapters.find((candidate) => candidate.id === "a1");
    const unit = course.units.find((candidate) => candidate.id === "a1-personal-info");
    const skillById = new Map(course.skills.map((skill) => [skill.id, skill]));
    const conceptById = new Map(course.concepts.map((concept) => [concept.id, concept]));
    const lessonById = new Map(course.lessons.map((lesson) => [lesson.id, lesson]));
    const prerequisiteSkills = (chapter?.prerequisiteSkillIds || []).map((skillId) => {
      const skill = skillById.get(skillId);
      const concept = conceptById.get(skill?.conceptId);
      return {
        id: skillId,
        dutch: concept?.dutch || "",
        introducedInLessonId: skill?.introducedInLessonId || ""
      };
    });
    const prerequisiteDutch = prerequisiteSkills.map((item) => String(item.dutch).toLowerCase());
    const requiredFoundationAreas = {
      greeting: prerequisiteDutch.some((value) => /^(?:hallo|goedemorgen|dag|tot ziens)$/.test(value)),
      help: prerequisiteDutch.some((value) => /(?:begrijp|herhal|langzaam|langzamer|help)/.test(value)),
      identity: prerequisiteDutch.some((value) => /(?:mijn naam|ik heet|ik woon)/.test(value)),
      details: prerequisiteDutch.some((value) => /^(?:adres|postcode|woonplaats|telefoonnummer|e-mailadres)$/.test(value)),
      numberOrTime: prerequisiteDutch.some((value) => /^(?:nul|een|twee|drie|vier|vijf|zes|zeven|acht|negen|tien|hoe laat is het|afspraak)$/.test(value))
    };
    const unitLessons = (unit?.lessonIds || []).map((id) => lessonById.get(id)).filter(Boolean);
    const normalLessonPrerequisiteFailures = unitLessons.flatMap((lesson) => (
      (lesson.prerequisiteSkillIds || []).filter((skillId) => {
        const skill = skillById.get(skillId);
        return !skill || !String(skill.introducedInLessonId || "").startsWith("a0-");
      }).map((skillId) => ({ lessonId: lesson.id, skillId }))
    ));
    const mission = (unit?.missionIds || [])
      .map((missionId) => course.missions.find((candidate) => candidate.id === missionId))
      .find(Boolean);
    const representedLessonIds = new Set((mission?.assessmentSkillIds || []).map((skillId) => (
      skillById.get(skillId)?.introducedInLessonId
    )).filter(Boolean));
    return {
      chapterPrerequisiteCount: prerequisiteSkills.length,
      nonA0ChapterPrerequisites: prerequisiteSkills
        .filter((item) => !item.introducedInLessonId.startsWith("a0-")),
      requiredFoundationAreas,
      normalLessonPrerequisiteFailures,
      unitLessonIds: unitLessons.map((lesson) => lesson.id),
      missionId: mission?.id || "",
      missingPrerequisiteLessonIds: unitLessons.map((lesson) => lesson.id)
        .filter((lessonId) => !(mission?.prerequisites?.lessonIds || []).includes(lessonId)),
      missingRepresentativeLessonIds: unitLessons.map((lesson) => lesson.id)
        .filter((lessonId) => !representedLessonIds.has(lessonId)),
      assessmentWithoutPrerequisite: (mission?.assessmentSkillIds || [])
        .filter((skillId) => !(mission?.prerequisites?.skillIds || []).includes(skillId)),
      variants: (mission?.variants || []).map((variant) => {
        const useSkills = new Set(
          variant.questions.filter((question) => question.phase === "use").flatMap(getQuestionSkillIds)
        );
        const checkQuestions = variant.questions.filter((question) => question.phase === "independent-check");
        const checkSkills = new Set(checkQuestions.flatMap(getQuestionSkillIds));
        return {
          id: variant.id,
          checkCount: checkQuestions.length,
          missingUseSkills: (mission?.assessmentSkillIds || []).filter((skillId) => !useSkills.has(skillId)),
          missingCheckSkills: (mission?.assessmentSkillIds || []).filter((skillId) => !checkSkills.has(skillId))
        };
      })
    };
  });

  expect(audit.chapterPrerequisiteCount).toBeGreaterThanOrEqual(5);
  expect(audit.nonA0ChapterPrerequisites).toEqual([]);
  expect(audit.requiredFoundationAreas).toEqual({
    greeting: true,
    help: true,
    identity: true,
    details: true,
    numberOrTime: true
  });
  expect(audit.normalLessonPrerequisiteFailures).toEqual([]);
  expect(audit.unitLessonIds).toEqual(["a1-details-forms"]);
  expect(audit.missionId).toBe("a1-personal-info-mission");
  expect(audit.missingPrerequisiteLessonIds).toEqual([]);
  expect(audit.missingRepresentativeLessonIds).toEqual([]);
  expect(audit.assessmentWithoutPrerequisite).toEqual([]);
  expect(audit.variants.length).toBeGreaterThan(0);
  for (const variant of audit.variants) {
    expect(variant.checkCount, variant.id).toBeGreaterThanOrEqual(4);
    expect(variant.checkCount, variant.id).toBeLessThanOrEqual(6);
    expect(variant.missingUseSkills, variant.id).toEqual([]);
    expect(variant.missingCheckSkills, variant.id).toEqual([]);
  }
});

test("A1 Unit 1 preview, teaching, and mission stay inside phone tablet and desktop widths", async ({ page }) => {
  await openCleanApp(page, { selectedChapterId: "a1" });
  await page.evaluate(() => finishLaunch());

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 }
  ]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => showLessonPreview("a1-details-forms"));
    await expect(page.locator(".learning-preview")).toBeVisible();
    await settle(page);
    const previewBounds = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
      action: (() => {
        const rect = document.querySelector(".learning-preview-action")?.getBoundingClientRect();
        return rect ? { left: rect.left, right: rect.right } : null;
      })()
    }));
    expect(previewBounds.scrollWidth, `${viewport.width}px preview`).toBeLessThanOrEqual(previewBounds.viewportWidth + 1);
    expect(previewBounds.action?.left, `${viewport.width}px preview action`).toBeGreaterThanOrEqual(-1);
    expect(previewBounds.action?.right, `${viewport.width}px preview action`).toBeLessThanOrEqual(previewBounds.viewportWidth + 1);

    await page.evaluate(() => showLessonPreview("a1-personal-info-mission"));
    await expect(page.locator(".learning-preview.mission-preview")).toBeVisible();
    const missionOverflow = await page.evaluate(() => (
      document.documentElement.scrollWidth > window.innerWidth + 1
    ));
    expect(missionOverflow, `${viewport.width}px mission preview`).toBe(false);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => showLessonPreview("a1-details-forms"));
  await page.locator('.learning-preview [data-action="start"]').click();
  await expect(page.locator(".learning-teaching-card")).toBeVisible();
  const teachingOverflow = await page.evaluate(() => (
    document.documentElement.scrollWidth > window.innerWidth + 1
  ));
  expect(teachingOverflow).toBe(false);
});

test("A1 Unit 2 has four sequenced lessons with capped complete learning runs", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-family-people");
    const conceptById = new Map(course.concepts.map((concept) => [concept.id, concept]));
    const lessons = (unit?.lessonIds || [])
      .map((lessonId) => course.lessons.find((candidate) => candidate.id === lessonId))
      .filter(Boolean);
    return {
      unitId: unit?.id || "",
      outcomeUrdu: unit?.outcomeUrdu || "",
      lessonIds: lessons.map((lesson) => lesson.id),
      movedTargetsStillNew: lessons.flatMap((lesson) => lesson.newConceptIds || [])
        .map((conceptId) => String(conceptById.get(conceptId)?.dutch || "").toLowerCase())
        .filter((dutch) => [
          "mijn vader werkt vandaag",
          "wij eten samen in de avond"
        ].includes(dutch)),
      lessons: lessons.map((lesson) => ({
        id: lesson.id,
        outcomeUrdu: lesson.outcomeUrdu || lesson.learning?.outcomeUrdu || "",
        runs: lesson.learning.runs.map((run) => {
          const generated = buildLearningFirstSession(lesson, run);
          return {
            newConceptCount: run.newConceptIds.length,
            hasPattern: Boolean(run.patternId),
            phases: [...new Set(generated.map(getQuestionPhase))],
            checkCount: generated.filter((question) => getQuestionPhase(question) === "check").length
          };
        })
      }))
    };
  });

  expect(audit.unitId).toBe("a1-family-people");
  expect(audit.outcomeUrdu).toMatch(/[\u0600-\u06ff]/u);
  expect(audit.lessonIds).toEqual([
    "a1-people-family-articles",
    "a1-hebben-family",
    "a1-family-routine-extra",
    "a1-child-care"
  ]);
  expect(audit.movedTargetsStillNew).toEqual([]);
  for (const lesson of audit.lessons) {
    expect(lesson.outcomeUrdu, lesson.id).toMatch(/[\u0600-\u06ff]/u);
    expect(lesson.runs.length, lesson.id).toBeGreaterThan(0);
    for (const run of lesson.runs) {
      expect(run.newConceptCount, lesson.id).toBeLessThanOrEqual(5);
      expect(run.phases, lesson.id).toEqual(["learn", "understand", "guided", "use", "check"]);
      expect(run.checkCount, lesson.id).toBeGreaterThanOrEqual(4);
      expect(run.checkCount, lesson.id).toBeLessThanOrEqual(6);
    }
  }
});

test("A1 Unit 2 Use exercises and mission variants use family authored scenarios", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-family-people");
    const lessons = (unit?.lessonIds || [])
      .map((lessonId) => course.lessons.find((candidate) => candidate.id === lessonId))
      .filter(Boolean);
    const lessonRows = lessons.map((lesson) => {
      const byId = new Map((lesson.exercises || []).map((question) => [question.id, question]));
      const selectedUse = lesson.learning.runs.flatMap((run) => (
        (run.phases?.use?.exerciseIds || []).map((id) => byId.get(id)).filter(Boolean)
      )).filter((question) => question.scored !== false && !isInfoQuestion(question));
      return {
        id: lesson.id,
        selectedUseCount: selectedUse.length,
        invalid: selectedUse.filter((question) => (
          !/^a1-authored:[a-z0-9][a-z0-9:-]*$/i.test(String(question.scenarioSource || ""))
          || /personal-info/i.test(String(question.scenarioSource || ""))
        )).map((question) => ({ id: question.id, scenarioSource: question.scenarioSource || "" }))
      };
    });
    const mission = (unit?.missionIds || [])
      .map((missionId) => course.missions.find((candidate) => candidate.id === missionId))
      .find(Boolean);
    return {
      lessonRows,
      missionId: mission?.id || "",
      variants: (mission?.variants || []).map((variant) => ({
        id: variant.id,
        useCount: variant.questions.filter((question) => question.phase === "use").length,
        invalid: variant.questions.filter((question) => (
          !/^a1-authored:family-people-mission:[a-z0-9:-]+$/i.test(String(question.scenarioSource || ""))
          || /personal-info/i.test(String(question.scenarioSource || ""))
        )).map((question) => ({ id: question.id, scenarioSource: question.scenarioSource || "" }))
      }))
    };
  });

  for (const lesson of audit.lessonRows) {
    expect(lesson.selectedUseCount, lesson.id).toBeGreaterThan(0);
    expect(lesson.invalid, lesson.id).toEqual([]);
  }
  expect(audit.missionId).toBe("a1-family-people-mission");
  expect(audit.variants).toHaveLength(3);
  for (const variant of audit.variants) {
    expect(variant.useCount, variant.id).toBe(6);
    expect(variant.invalid, variant.id).toEqual([]);
  }
});

test("A1 Unit 2 teaches complete patterns and explicit possessive and negation contrasts", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-family-people");
    const lessons = (unit?.lessonIds || [])
      .map((lessonId) => course.lessons.find((candidate) => candidate.id === lessonId))
      .filter(Boolean);
    const dutchTokens = (value) => (
      String(value || "").match(/[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'-]*/g) || []
    );
    return lessons.map((lesson) => {
      const pattern = course.patterns.find((candidate) => candidate.id === lesson.pattern?.id);
      const selectedRunIndex = lesson.learning.runs.findIndex((run) => run.patternId === pattern?.id);
      const selectedRun = lesson.learning.runs[selectedRunIndex];
      const modelTokens = dutchTokens(pattern?.modelDutch);
      return {
        lessonId: lesson.id,
        patternId: pattern?.id || "",
        ownedModel: Boolean(pattern?.modelConceptId && lesson.conceptIds.includes(pattern.modelConceptId)),
        completeModel: modelTokens.length >= 3,
        selectedRunIndex,
        teachingBlockSelected: Boolean(selectedRun?.teachingBlocks?.some((block) => (
          block.type === "pattern" && block.patternId === pattern.id
        ))),
        completeUrduTeaching: [
          pattern?.titleUrdu,
          pattern?.modelUrdu,
          pattern?.explanationUrdu,
          pattern?.contrastUrdu,
          pattern?.commonMistakeUrdu
        ].every((value) => /[\u0600-\u06ff]/u.test(String(value || ""))),
        contrast: String(pattern?.contrastUrdu || "").toLowerCase()
      };
    });
  });

  expect(audit.map((item) => item.lessonId)).toEqual([
    "a1-people-family-articles",
    "a1-hebben-family",
    "a1-family-routine-extra",
    "a1-child-care"
  ]);
  for (const pattern of audit) {
    expect(pattern.patternId, pattern.lessonId).not.toBe("");
    expect(pattern.ownedModel, pattern.lessonId).toBe(true);
    expect(pattern.completeModel, pattern.lessonId).toBe(true);
    expect(pattern.selectedRunIndex, pattern.lessonId).toBe(0);
    expect(pattern.teachingBlockSelected, pattern.lessonId).toBe(true);
    expect(pattern.completeUrduTeaching, pattern.lessonId).toBe(true);
  }
  const articlePattern = audit.find((item) => item.lessonId === "a1-people-family-articles");
  // Repurposed (grammar spine §6.1): possessives ons/onze/uw/hun, not A0 articles.
  expect(articlePattern.contrast).toContain("ons huis");
  expect(articlePattern.contrast).toContain("uw kind");
  expect(articlePattern.contrast).toContain("hun huis");
  const hebbenPattern = audit.find((item) => item.lessonId === "a1-hebben-family");
  expect(hebbenPattern.contrast).toContain("geen");
  expect(hebbenPattern.contrast).toContain("niet");
});

test("A1 Unit 2 teaches the childcare handover document before checking it", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-family-people");
    const lessons = (unit?.lessonIds || [])
      .map((lessonId) => course.lessons.find((candidate) => candidate.id === lessonId))
      .filter(Boolean);
    const selectedDocuments = [];
    const runFormatFailures = [];
    const practicedTypes = new Set();
    for (const lesson of lessons) {
      const byId = new Map((lesson.exercises || []).map((question) => [question.id, question]));
      for (const run of lesson.learning.runs) {
        const phases = run.phases || {};
        const understand = (phases.understand?.exerciseIds || []).map((id) => byId.get(id)).filter(Boolean);
        const guided = (phases.guidedPractice?.exerciseIds || phases.guided?.exerciseIds || [])
          .map((id) => byId.get(id)).filter(Boolean);
        const use = (phases.use?.exerciseIds || []).map((id) => byId.get(id)).filter(Boolean);
        const check = (phases.independentCheck?.exerciseIds || phases.check?.exerciseIds || [])
          .map((id) => byId.get(id)).filter(Boolean);
        const earlierTypes = new Set([...understand, ...guided, ...use].map((question) => question.type));
        for (const question of [...understand, ...guided, ...use]) practicedTypes.add(question.type);
        const newCheckTypes = [...new Set(
          check.filter((question) => !earlierTypes.has(question.type)).map((question) => question.type)
        )];
        if (newCheckTypes.length) runFormatFailures.push({ lessonId: lesson.id, runId: run.id, newCheckTypes });
        for (const question of understand.filter((candidate) => candidate.type === "document-choice")) {
          const rows = question.document?.rows || [];
          selectedDocuments.push({
            lessonId: lesson.id,
            id: question.id,
            phase: question.phase,
            kind: question.document?.documentKind || "",
            labels: rows.map((row) => row.label),
            values: rows.map((row) => row.value),
            owned: Boolean(question.conceptIds?.length && question.skillIds?.length),
            authentic: question.authenticDocument === true
          });
        }
      }
    }
    const mission = (unit?.missionIds || [])
      .map((missionId) => course.missions.find((candidate) => candidate.id === missionId))
      .find(Boolean);
    const missionFormatFailures = (mission?.variants || []).flatMap((variant) => {
      const useTypes = new Set(
        variant.questions.filter((question) => question.phase === "use").map((question) => question.type)
      );
      return [...new Set(
        variant.questions
          .filter((question) => question.phase === "independent-check")
          .filter((question) => !useTypes.has(question.type) && !practicedTypes.has(question.type))
          .map((question) => question.type)
      )].map((type) => ({ variantId: variant.id, type }));
    });
    return { selectedDocuments, runFormatFailures, missionFormatFailures };
  });

  expect(audit.selectedDocuments).toHaveLength(1);
  expect(audit.selectedDocuments[0]).toMatchObject({
    lessonId: "a1-child-care",
    phase: "understand",
    kind: "child-care-handover-card",
    owned: true,
    authentic: true
  });
  expect(audit.selectedDocuments[0].labels).toEqual(["Leeftijd", "Brengen", "Ophalen", "Eten mee"]);
  expect(audit.selectedDocuments[0].values).toEqual(["5 jaar", "08:00", "17:00", "ja"]);
  expect(audit.runFormatFailures).toEqual([]);
  expect(audit.missionFormatFailures).toEqual([]);
});

test("A1 Unit 2 prerequisites and mission cover every lesson skill in order", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const chapter = course.chapters.find((candidate) => candidate.id === "a1");
    const unit = course.units.find((candidate) => candidate.id === "a1-family-people");
    const lessonById = new Map(course.lessons.map((lesson) => [lesson.id, lesson]));
    const skillById = new Map(course.skills.map((skill) => [skill.id, skill]));
    const chapterOrder = new Map((chapter?.lessonIds || []).map((lessonId, index) => [lessonId, index]));
    const unitLessons = (unit?.lessonIds || []).map((lessonId) => lessonById.get(lessonId)).filter(Boolean);
    const chronologyFailures = unitLessons.flatMap((lesson) => {
      const lessonIndex = chapterOrder.get(lesson.id);
      const prerequisiteLessonIds = new Set([
        ...(lesson.prerequisites?.lessonIds || []),
        ...(lesson.prerequisiteSkillIds || []).map((skillId) => skillById.get(skillId)?.introducedInLessonId)
      ].filter(Boolean));
      return [...prerequisiteLessonIds].filter((prerequisiteLessonId) => {
        if (prerequisiteLessonId.startsWith("a0-")) return false;
        const prerequisiteIndex = chapterOrder.get(prerequisiteLessonId);
        return prerequisiteIndex === undefined || prerequisiteIndex >= lessonIndex;
      }).map((prerequisiteLessonId) => ({ lessonId: lesson.id, prerequisiteLessonId }));
    });
    const mission = (unit?.missionIds || [])
      .map((missionId) => course.missions.find((candidate) => candidate.id === missionId))
      .find(Boolean);
    const representedLessonIds = new Set((mission?.assessmentSkillIds || []).map((skillId) => (
      skillById.get(skillId)?.introducedInLessonId
    )).filter(Boolean));
    return {
      unitLessonIds: unitLessons.map((lesson) => lesson.id),
      chronologyFailures,
      missionId: mission?.id || "",
      missionPrerequisiteLessonIds: mission?.prerequisites?.lessonIds || [],
      assessmentSkillCount: mission?.assessmentSkillIds?.length || 0,
      missingRepresentativeLessonIds: unitLessons.map((lesson) => lesson.id)
        .filter((lessonId) => !representedLessonIds.has(lessonId)),
      assessmentWithoutPrerequisite: (mission?.assessmentSkillIds || [])
        .filter((skillId) => !(mission?.prerequisites?.skillIds || []).includes(skillId)),
      variants: (mission?.variants || []).map((variant) => {
        const useQuestions = variant.questions.filter((question) => question.phase === "use");
        const checkQuestions = variant.questions.filter((question) => question.phase === "independent-check");
        const useSkills = new Set(useQuestions.flatMap(getQuestionSkillIds));
        const checkSkills = new Set(checkQuestions.flatMap(getQuestionSkillIds));
        return {
          id: variant.id,
          checkCount: checkQuestions.length,
          missingUseSkills: (mission?.assessmentSkillIds || []).filter((skillId) => !useSkills.has(skillId)),
          missingCheckSkills: (mission?.assessmentSkillIds || []).filter((skillId) => !checkSkills.has(skillId)),
          missingCorrectionHelp: checkQuestions.filter((question) => (
            !question.hintUrdu || !question.explainCorrectUrdu || !question.explainWrongUrdu
          )).map((question) => question.id)
        };
      })
    };
  });

  expect(audit.chronologyFailures).toEqual([]);
  expect(audit.missionId).toBe("a1-family-people-mission");
  expect(audit.missionPrerequisiteLessonIds).toEqual(audit.unitLessonIds);
  expect(audit.assessmentSkillCount).toBeGreaterThanOrEqual(4);
  expect(audit.assessmentSkillCount).toBeLessThanOrEqual(6);
  expect(audit.missingRepresentativeLessonIds).toEqual([]);
  expect(audit.assessmentWithoutPrerequisite).toEqual([]);
  expect(audit.variants).toHaveLength(3);
  for (const variant of audit.variants) {
    expect(variant.checkCount, variant.id).toBeGreaterThanOrEqual(4);
    expect(variant.checkCount, variant.id).toBeLessThanOrEqual(6);
    expect(variant.missingUseSkills, variant.id).toEqual([]);
    expect(variant.missingCheckSkills, variant.id).toEqual([]);
    expect(variant.missingCorrectionHelp, variant.id).toEqual([]);
  }
});

test("A1 Unit 2 preview, teaching, document, and mission fit phone tablet and desktop", async ({ page }) => {
  await openCleanApp(page, { selectedChapterId: "a1" });
  await page.evaluate(() => finishLaunch());

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 }
  ]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => showLessonPreview("a1-child-care"));
    await expect(page.locator(".learning-preview")).toBeVisible();
    const previewOverflow = await page.evaluate(() => (
      document.documentElement.scrollWidth > window.innerWidth + 1
    ));
    expect(previewOverflow, `${viewport.width}px lesson preview`).toBe(false);

    await page.evaluate(() => showLessonPreview("a1-family-people-mission"));
    await expect(page.locator(".learning-preview.mission-preview")).toBeVisible();
    const missionOverflow = await page.evaluate(() => (
      document.documentElement.scrollWidth > window.innerWidth + 1
    ));
    expect(missionOverflow, `${viewport.width}px mission preview`).toBe(false);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => showLessonPreview("a1-child-care"));
  await page.locator('.learning-preview [data-action="start"]').click();
  await expect(page.locator(".learning-teaching-card")).toBeVisible();
  const teachingOverflow = await page.evaluate(() => (
    document.documentElement.scrollWidth > window.innerWidth + 1
  ));
  expect(teachingOverflow).toBe(false);
});

test("A1 Unit 3 has four focused lessons with capped complete learning runs", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-daily-routine");
    const lessons = (unit?.lessonIds || [])
      .map((lessonId) => course.lessons.find((candidate) => candidate.id === lessonId))
      .filter(Boolean);
    return {
      unitId: unit?.id || "",
      outcomeUrdu: unit?.outcomeUrdu || "",
      lessonIds: lessons.map((lesson) => lesson.id),
      conceptCounts: lessons.map((lesson) => lesson.conceptIds.length),
      lessons: lessons.map((lesson) => ({
        id: lesson.id,
        unitLabel: lesson.unit,
        outcomeUrdu: lesson.outcomeUrdu || lesson.learning?.outcomeUrdu || "",
        runs: lesson.learning.runs.map((run) => {
          const generated = buildLearningFirstSession(lesson, run);
          return {
            newConceptCount: run.newConceptIds.length,
            reviewOnly: run.newConceptIds.length === 0,
            phases: [...new Set(generated.map(getQuestionPhase))],
            checkCount: generated.filter((question) => getQuestionPhase(question) === "check").length
          };
        })
      }))
    };
  });

  expect(audit.unitId).toBe("a1-daily-routine");
  expect(audit.outcomeUrdu).toMatch(/[\u0600-\u06ff]/u);
  expect(audit.lessonIds).toEqual([
    "a1-present-time",
    "a1-daily-routine",
    "a1-calendar-time",
    "a1-weather-clothes"
  ]);
  expect(audit.conceptCounts).toEqual([11, 13, 6, 5]);
  for (const lesson of audit.lessons) {
    expect(lesson.unitLabel, lesson.id).toBe("A1: روزمرہ معمول");
    expect(lesson.outcomeUrdu, lesson.id).toMatch(/[\u0600-\u06ff]/u);
    expect(lesson.runs.length, lesson.id).toBeGreaterThan(0);
    for (const run of lesson.runs) {
      expect(run.reviewOnly, lesson.id).toBe(false);
      expect(run.newConceptCount, lesson.id).toBeLessThanOrEqual(5);
      expect(run.phases, lesson.id).toEqual(["learn", "understand", "guided", "use", "check"]);
      expect(run.checkCount, lesson.id).toBeGreaterThanOrEqual(4);
      expect(run.checkCount, lesson.id).toBeLessThanOrEqual(6);
    }
  }
});

test("A1 Unit 3 Use exercises and mission variants use authored routine scenarios", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-daily-routine");
    const lessons = (unit?.lessonIds || [])
      .map((lessonId) => course.lessons.find((candidate) => candidate.id === lessonId))
      .filter(Boolean);
    const lessonRows = lessons.map((lesson) => {
      const byId = new Map((lesson.exercises || []).map((question) => [question.id, question]));
      const selectedUse = lesson.learning.runs.flatMap((run) => (
        (run.phases?.use?.exerciseIds || []).map((id) => byId.get(id)).filter(Boolean)
      )).filter((question) => question.scored !== false && !isInfoQuestion(question));
      return {
        id: lesson.id,
        selectedUseCount: selectedUse.length,
        invalid: selectedUse.filter((question) => (
          !/^a1-authored:[a-z0-9][a-z0-9:-]*$/i.test(String(question.scenarioSource || ""))
          || /personal-info|family-people/i.test(String(question.scenarioSource || ""))
        )).map((question) => ({ id: question.id, scenarioSource: question.scenarioSource || "" }))
      };
    });
    const mission = (unit?.missionIds || [])
      .map((missionId) => course.missions.find((candidate) => candidate.id === missionId))
      .find(Boolean);
    return {
      lessonRows,
      missionId: mission?.id || "",
      variants: (mission?.variants || []).map((variant) => ({
        id: variant.id,
        useCount: variant.questions.filter((question) => question.phase === "use").length,
        checkCount: variant.questions.filter((question) => question.phase === "independent-check").length,
        invalid: variant.questions.filter((question) => (
          !/^a1-authored:daily-routine-mission:[a-z0-9:-]+$/i.test(String(question.scenarioSource || ""))
        )).map((question) => ({ id: question.id, scenarioSource: question.scenarioSource || "" }))
      }))
    };
  });

  for (const lesson of audit.lessonRows) {
    expect(lesson.selectedUseCount, lesson.id).toBeGreaterThan(0);
    expect(lesson.invalid, lesson.id).toEqual([]);
  }
  expect(audit.missionId).toBe("a1-daily-routine-mission");
  expect(audit.variants).toHaveLength(3);
  for (const variant of audit.variants) {
    expect(variant.useCount, variant.id).toBe(6);
    expect(variant.checkCount, variant.id).toBe(6);
    expect(variant.invalid, variant.id).toEqual([]);
  }
});

test("A1 Unit 3 teaching and patterns explain time order routine and weather", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-daily-routine");
    const conceptById = new Map(course.concepts.map((concept) => [concept.id, concept]));
    const lessons = (unit?.lessonIds || [])
      .map((lessonId) => course.lessons.find((candidate) => candidate.id === lessonId))
      .filter(Boolean);
    const dutchTokens = (value) => (
      String(value || "").toLowerCase().match(/[a-zà-ÿ][a-zà-ÿ'-]*/g) || []
    );
    return {
      concepts: lessons.flatMap((lesson) => lesson.newConceptIds.map((conceptId) => {
        const concept = conceptById.get(conceptId);
        return {
          lessonId: lesson.id,
          dutch: concept?.dutch || "",
          manualSource: String(concept?.guidanceSource || "").startsWith("a1-authored:"),
          pronunciationReviewed: concept?.pronunciationReview === "a1-authored-manual-v1",
          complete: [
            concept?.usageUrdu,
            concept?.usageBoundaryUrdu,
            concept?.commonConfusionUrdu,
            concept?.exampleDutch,
            concept?.exampleUrdu,
            concept?.pronunciationUrdu
          ].every((value) => String(value || "").trim().length > 0)
        };
      })),
      patterns: lessons.map((lesson) => {
        const pattern = course.patterns.find((candidate) => candidate.id === lesson.pattern?.id);
        const modelTokens = new Set(dutchTokens(pattern?.modelDutch));
        const highlightTokens = dutchTokens(pattern?.highlight);
        return {
          lessonId: lesson.id,
          patternId: pattern?.id || "",
          modelDutch: String(pattern?.modelDutch || "").toLowerCase(),
          highlightOwned: highlightTokens.length > 0 && highlightTokens.every((token) => modelTokens.has(token)),
          completeUrduTeaching: [
            pattern?.titleUrdu,
            pattern?.modelUrdu,
            pattern?.explanationUrdu,
            pattern?.contrastUrdu,
            pattern?.commonMistakeUrdu
          ].every((value) => /[\u0600-\u06ff]/u.test(String(value || ""))),
          contrast: String(pattern?.contrastUrdu || "").toLowerCase()
        };
      })
    };
  });

  expect(audit.concepts.length).toBe(27);
  for (const concept of audit.concepts) {
    expect(concept.manualSource, `${concept.lessonId}: ${concept.dutch}`).toBe(true);
    expect(concept.pronunciationReviewed, `${concept.lessonId}: ${concept.dutch}`).toBe(true);
    expect(concept.complete, `${concept.lessonId}: ${concept.dutch}`).toBe(true);
  }
  for (const pattern of audit.patterns) {
    expect(pattern.patternId, pattern.lessonId).not.toBe("");
    expect(pattern.highlightOwned, pattern.lessonId).toBe(true);
    expect(pattern.completeUrduTeaching, pattern.lessonId).toBe(true);
  }
  // Repurposed (grammar spine §6.2): stem spelling builds on the A0 pen/peen lesson.
  expect(audit.patterns.find((item) => item.lessonId === "a1-present-time")?.contrast)
    .toContain("pen");
  expect(audit.patterns.find((item) => item.lessonId === "a1-daily-routine")?.contrast)
    .toContain("sta op");
  expect(audit.patterns.find((item) => item.lessonId === "a1-daily-routine")?.contrast)
    .toContain("opstaan");
  expect(audit.patterns.find((item) => item.lessonId === "a1-calendar-time")?.contrast)
    .toContain("in de middag");
  expect(audit.patterns.find((item) => item.lessonId === "a1-weather-clothes")?.contrast)
    .toContain("het regent");
});

test("A1 Unit 3 teaches the schedule message before checking document reading", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-daily-routine");
    const lessons = (unit?.lessonIds || [])
      .map((lessonId) => course.lessons.find((candidate) => candidate.id === lessonId))
      .filter(Boolean);
    const selectedDocuments = [];
    const runFormatFailures = [];
    const practicedTypes = new Set();
    for (const lesson of lessons) {
      const byId = new Map((lesson.exercises || []).map((question) => [question.id, question]));
      for (const run of lesson.learning.runs) {
        const phases = run.phases || {};
        const understand = (phases.understand?.exerciseIds || []).map((id) => byId.get(id)).filter(Boolean);
        const guided = (phases.guidedPractice?.exerciseIds || phases.guided?.exerciseIds || [])
          .map((id) => byId.get(id)).filter(Boolean);
        const use = (phases.use?.exerciseIds || []).map((id) => byId.get(id)).filter(Boolean);
        const check = (phases.independentCheck?.exerciseIds || phases.check?.exerciseIds || [])
          .map((id) => byId.get(id)).filter(Boolean);
        const earlierTypes = new Set([...understand, ...guided, ...use].map((question) => question.type));
        for (const question of [...understand, ...guided, ...use]) practicedTypes.add(question.type);
        const newCheckTypes = [...new Set(
          check.filter((question) => !earlierTypes.has(question.type)).map((question) => question.type)
        )];
        if (newCheckTypes.length) runFormatFailures.push({ lessonId: lesson.id, runId: run.id, newCheckTypes });
        for (const question of understand.filter((candidate) => candidate.type === "document-choice")) {
          selectedDocuments.push({
            lessonId: lesson.id,
            phase: question.phase,
            kind: question.document?.documentKind || "",
            rows: question.document?.rows || [],
            owned: Boolean(question.conceptIds?.length && question.skillIds?.length),
            authentic: question.authenticDocument === true
          });
        }
      }
    }
    const mission = (unit?.missionIds || [])
      .map((missionId) => course.missions.find((candidate) => candidate.id === missionId))
      .find(Boolean);
    const missionFormatFailures = (mission?.variants || []).flatMap((variant) => {
      const useTypes = new Set(
        variant.questions.filter((question) => question.phase === "use").map((question) => question.type)
      );
      return [...new Set(
        variant.questions
          .filter((question) => question.phase === "independent-check")
          .filter((question) => !useTypes.has(question.type) && !practicedTypes.has(question.type))
          .map((question) => question.type)
      )].map((type) => ({ variantId: variant.id, type }));
    });
    return { selectedDocuments, runFormatFailures, missionFormatFailures };
  });

  expect(audit.selectedDocuments).toHaveLength(1);
  expect(audit.selectedDocuments[0]).toMatchObject({
    lessonId: "a1-calendar-time",
    phase: "understand",
    kind: "weekly-schedule-message",
    owned: true,
    authentic: true
  });
  expect(audit.selectedDocuments[0].rows).toEqual([
    { label: "ik kom op maandag", value: "09:00" },
    { label: "op tijd", value: "09:00" },
    { label: "ik ben te laat", value: "09:15" }
  ]);
  expect(audit.runFormatFailures).toEqual([]);
  expect(audit.missionFormatFailures).toEqual([]);
});

test("A1 Unit 3 prerequisites and mission cover every lesson skill in order", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const chapter = course.chapters.find((candidate) => candidate.id === "a1");
    const unit = course.units.find((candidate) => candidate.id === "a1-daily-routine");
    const lessonById = new Map(course.lessons.map((lesson) => [lesson.id, lesson]));
    const skillById = new Map(course.skills.map((skill) => [skill.id, skill]));
    const chapterOrder = new Map((chapter?.lessonIds || []).map((lessonId, index) => [lessonId, index]));
    const unitLessons = (unit?.lessonIds || []).map((lessonId) => lessonById.get(lessonId)).filter(Boolean);
    const chronologyFailures = unitLessons.flatMap((lesson) => {
      const lessonIndex = chapterOrder.get(lesson.id);
      const prerequisiteLessonIds = new Set([
        ...(lesson.prerequisites?.lessonIds || []),
        ...(lesson.prerequisiteSkillIds || []).map((skillId) => skillById.get(skillId)?.introducedInLessonId)
      ].filter(Boolean));
      return [...prerequisiteLessonIds].filter((prerequisiteLessonId) => {
        if (prerequisiteLessonId.startsWith("a0-")) return false;
        const prerequisiteIndex = chapterOrder.get(prerequisiteLessonId);
        return prerequisiteIndex === undefined || prerequisiteIndex >= lessonIndex;
      }).map((prerequisiteLessonId) => ({ lessonId: lesson.id, prerequisiteLessonId }));
    });
    const mission = (unit?.missionIds || [])
      .map((missionId) => course.missions.find((candidate) => candidate.id === missionId))
      .find(Boolean);
    const representedLessonIds = new Set((mission?.assessmentSkillIds || []).map((skillId) => (
      skillById.get(skillId)?.introducedInLessonId
    )).filter(Boolean));
    return {
      unitLessonIds: unitLessons.map((lesson) => lesson.id),
      chronologyFailures,
      missionId: mission?.id || "",
      missionPrerequisiteLessonIds: mission?.prerequisites?.lessonIds || [],
      assessmentSkillCount: mission?.assessmentSkillIds?.length || 0,
      missingRepresentativeLessonIds: unitLessons.map((lesson) => lesson.id)
        .filter((lessonId) => !representedLessonIds.has(lessonId)),
      variants: (mission?.variants || []).map((variant) => {
        const useQuestions = variant.questions.filter((question) => question.phase === "use");
        const checkQuestions = variant.questions.filter((question) => question.phase === "independent-check");
        const useSkills = new Set(useQuestions.flatMap(getQuestionSkillIds));
        const checkSkills = new Set(checkQuestions.flatMap(getQuestionSkillIds));
        return {
          id: variant.id,
          checkCount: checkQuestions.length,
          missingUseSkills: (mission?.assessmentSkillIds || []).filter((skillId) => !useSkills.has(skillId)),
          missingCheckSkills: (mission?.assessmentSkillIds || []).filter((skillId) => !checkSkills.has(skillId)),
          missingCorrectionHelp: checkQuestions.filter((question) => (
            !question.hintUrdu || !question.explainCorrectUrdu || !question.explainWrongUrdu
          )).map((question) => question.id)
        };
      })
    };
  });

  expect(audit.chronologyFailures).toEqual([]);
  expect(audit.missionId).toBe("a1-daily-routine-mission");
  expect(audit.missionPrerequisiteLessonIds).toEqual(audit.unitLessonIds);
  expect(audit.assessmentSkillCount).toBe(6);
  expect(audit.missingRepresentativeLessonIds).toEqual([]);
  expect(audit.variants).toHaveLength(3);
  for (const variant of audit.variants) {
    expect(variant.checkCount, variant.id).toBe(6);
    expect(variant.missingUseSkills, variant.id).toEqual([]);
    expect(variant.missingCheckSkills, variant.id).toEqual([]);
    expect(variant.missingCorrectionHelp, variant.id).toEqual([]);
  }
});

test("A1 Unit 3 preview teaching schedule and mission fit phone tablet and desktop", async ({ page }) => {
  await openCleanApp(page, { selectedChapterId: "a1" });
  await page.evaluate(() => finishLaunch());

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 }
  ]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => showLessonPreview("a1-calendar-time"));
    await expect(page.locator(".learning-preview")).toBeVisible();
    const previewOverflow = await page.evaluate(() => (
      document.documentElement.scrollWidth > window.innerWidth + 1
    ));
    expect(previewOverflow, `${viewport.width}px lesson preview`).toBe(false);

    await page.evaluate(() => showLessonPreview("a1-daily-routine-mission"));
    await expect(page.locator(".learning-preview.mission-preview")).toBeVisible();
    const missionOverflow = await page.evaluate(() => (
      document.documentElement.scrollWidth > window.innerWidth + 1
    ));
    expect(missionOverflow, `${viewport.width}px mission preview`).toBe(false);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => showLessonPreview("a1-calendar-time"));
  await page.locator('.learning-preview [data-action="start"]').click();
  await expect(page.locator(".learning-teaching-card")).toBeVisible();
  const teachingOverflow = await page.evaluate(() => (
    document.documentElement.scrollWidth > window.innerWidth + 1
  ));
  expect(teachingOverflow).toBe(false);
});

test("A1 Unit 4 has four ordered lessons and retires, merges, or moves the old path nodes", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-questions-help");
    const workUnit = course.units.find((candidate) => candidate.id === "a1-work-school-messages");
    const lessons = (unit?.lessonIds || [])
      .map((lessonId) => course.lessons.find((candidate) => candidate.id === lessonId))
      .filter(Boolean);
    return {
      lessonIds: lessons.map((lesson) => lesson.id),
      conceptCounts: lessons.map((lesson) => lesson.conceptIds.length),
      retiredReviewPresent: course.lessons.some((lesson) => lesson.id === "a1-questions-revision"),
      mergedPolitePresent: course.lessons.some((lesson) => lesson.id === "a1-polite-chunks"),
      shortMessagesInUnit4: unit?.lessonIds.includes("a1-short-messages") || false,
      shortMessagesInUnit9: workUnit?.lessonIds.includes("a1-short-messages") || false,
      lessons: lessons.map((lesson) => ({
        id: lesson.id,
        unitLabel: lesson.unit,
        outcomeUrdu: lesson.outcomeUrdu,
        runs: lesson.learning.runs.map((run) => {
          const generated = buildLearningFirstSession(lesson, run);
          return {
            newConceptCount: run.newConceptIds.length,
            reviewOnly: run.newConceptIds.length === 0,
            phases: [...new Set(generated.map(getQuestionPhase))],
            checkCount: generated.filter((question) => getQuestionPhase(question) === "check").length
          };
        })
      }))
    };
  });

  expect(audit.lessonIds).toEqual([
    "a1-questions",
    "a1-object-pronouns",
    "a1-modal-verbs",
    "a1-phone-calls"
  ]);
  expect(audit.conceptCounts).toEqual([9, 10, 10, 10]);
  expect(audit.retiredReviewPresent).toBe(false);
  expect(audit.mergedPolitePresent).toBe(false);
  expect(audit.shortMessagesInUnit4).toBe(false);
  expect(audit.shortMessagesInUnit9).toBe(true);
  for (const lesson of audit.lessons) {
    expect(lesson.unitLabel, lesson.id).toBe("A1: سوال، مدد اور فون");
    expect(lesson.outcomeUrdu, lesson.id).toMatch(/[\u0600-\u06ff]/u);
    for (const run of lesson.runs) {
      expect(run.reviewOnly, lesson.id).toBe(false);
      expect(run.newConceptCount, lesson.id).toBeLessThanOrEqual(5);
      expect(run.phases, lesson.id).toEqual(["learn", "understand", "guided", "use", "check"]);
      expect(run.checkCount, lesson.id).toBeGreaterThanOrEqual(4);
      expect(run.checkCount, lesson.id).toBeLessThanOrEqual(6);
    }
  }
});

test("A1 Unit 4 Use tasks and mission variants keep authored practical provenance", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-questions-help");
    const lessons = (unit?.lessonIds || [])
      .map((lessonId) => course.lessons.find((candidate) => candidate.id === lessonId))
      .filter(Boolean);
    const lessonRows = lessons.map((lesson) => {
      const byId = new Map(lesson.exercises.map((question) => [question.id, question]));
      const selectedUse = lesson.learning.runs.flatMap((run) => (
        run.phases.use.exerciseIds.map((id) => byId.get(id)).filter(Boolean)
      )).filter((question) => question.scored !== false && !isInfoQuestion(question));
      return {
        id: lesson.id,
        count: selectedUse.length,
        invalid: selectedUse.filter((question) => (
          !/^a1-authored:[a-z0-9][a-z0-9:-]*$/i.test(String(question.scenarioSource || ""))
          || /daily-routine|family-people|personal-info/i.test(String(question.scenarioSource || ""))
        )).map((question) => question.id)
      };
    });
    const mission = course.missions.find((candidate) => candidate.id === "a1-mission-phone-internet");
    return {
      lessonRows,
      variants: (mission?.variants || []).map((variant) => ({
        id: variant.id,
        useCount: variant.questions.filter((question) => question.phase === "use").length,
        checkCount: variant.questions.filter((question) => question.phase === "independent-check").length,
        invalid: variant.questions.filter((question) => (
          !/^a1-authored:questions-calls-appointments-mission:[a-z0-9:-]+$/i
            .test(String(question.scenarioSource || ""))
        )).map((question) => question.id)
      }))
    };
  });

  for (const lesson of audit.lessonRows) {
    expect(lesson.count, lesson.id).toBeGreaterThan(0);
    expect(lesson.invalid, lesson.id).toEqual([]);
  }
  expect(audit.variants).toHaveLength(3);
  for (const variant of audit.variants) {
    expect(variant.useCount, variant.id).toBe(6);
    expect(variant.checkCount, variant.id).toBe(6);
    expect(variant.invalid, variant.id).toEqual([]);
  }
});

test("A1 Unit 4 manually teaches every new question help modal and call target", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-questions-help");
    const conceptById = new Map(course.concepts.map((concept) => [concept.id, concept]));
    const lessons = (unit?.lessonIds || [])
      .map((lessonId) => course.lessons.find((candidate) => candidate.id === lessonId))
      .filter(Boolean);
    const dutchTokens = (value) => (
      String(value || "").toLowerCase().match(/[a-zà-ÿ][a-zà-ÿ'-]*/g) || []
    );
    return {
      concepts: lessons.flatMap((lesson) => lesson.newConceptIds.map((conceptId) => {
        const concept = conceptById.get(conceptId);
        return {
          lessonId: lesson.id,
          dutch: concept?.dutch || "",
          manual: String(concept?.guidanceSource || "").startsWith("a1-authored:"),
          pronunciation: concept?.pronunciationReview === "a1-authored-manual-v1",
          complete: [concept?.usageUrdu, concept?.usageBoundaryUrdu, concept?.commonConfusionUrdu,
            concept?.exampleDutch, concept?.exampleUrdu, concept?.pronunciationUrdu]
            .every((value) => String(value || "").trim().length > 0)
        };
      })),
      patterns: lessons.map((lesson) => {
        const pattern = course.patterns.find((candidate) => candidate.id === lesson.pattern?.id);
        const modelTokens = new Set(dutchTokens(pattern?.modelDutch));
        return {
          lessonId: lesson.id,
          id: pattern?.id || "",
          highlightOwned: dutchTokens(pattern?.highlight).every((token) => modelTokens.has(token)),
          complete: [pattern?.titleUrdu, pattern?.modelUrdu, pattern?.explanationUrdu,
            pattern?.contrastUrdu, pattern?.commonMistakeUrdu]
            .every((value) => /[\u0600-\u06ff]/u.test(String(value || "")))
        };
      })
    };
  });

  expect(audit.concepts).toHaveLength(37);
  for (const concept of audit.concepts) {
    expect(concept.manual, `${concept.lessonId}: ${concept.dutch}`).toBe(true);
    expect(concept.pronunciation, `${concept.lessonId}: ${concept.dutch}`).toBe(true);
    expect(concept.complete, `${concept.lessonId}: ${concept.dutch}`).toBe(true);
  }
  expect(audit.patterns).toHaveLength(4);
  for (const pattern of audit.patterns) {
    expect(pattern.id, pattern.lessonId).not.toBe("");
    expect(pattern.highlightOwned, pattern.lessonId).toBe(true);
    expect(pattern.complete, pattern.lessonId).toBe(true);
  }
});

test("A1 Unit 4 teaches phone notes before document checks", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-questions-help");
    const lessons = (unit?.lessonIds || [])
      .map((lessonId) => course.lessons.find((candidate) => candidate.id === lessonId))
      .filter(Boolean);
    const documents = [];
    const formatFailures = [];
    const practicedTypes = new Set();
    for (const lesson of lessons) {
      const byId = new Map(lesson.exercises.map((question) => [question.id, question]));
      for (const run of lesson.learning.runs) {
        const phases = run.phases;
        const understand = phases.understand.exerciseIds.map((id) => byId.get(id)).filter(Boolean);
        const guided = phases.guidedPractice.exerciseIds.map((id) => byId.get(id)).filter(Boolean);
        const use = phases.use.exerciseIds.map((id) => byId.get(id)).filter(Boolean);
        const check = phases.independentCheck.exerciseIds.map((id) => byId.get(id)).filter(Boolean);
        const earlierTypes = new Set([...understand, ...guided, ...use].map((question) => question.type));
        for (const question of [...understand, ...guided, ...use]) practicedTypes.add(question.type);
        const newTypes = [...new Set(check.filter((question) => !earlierTypes.has(question.type))
          .map((question) => question.type))];
        if (newTypes.length) formatFailures.push({ lessonId: lesson.id, runId: run.id, newTypes });
        for (const question of understand.filter((candidate) => candidate.type === "document-choice")) {
          documents.push({
            lessonId: lesson.id,
            kind: question.document?.documentKind || "",
            rows: question.document?.rows || [],
            owned: Boolean(question.conceptIds?.length && question.skillIds?.length),
            authentic: question.authenticDocument === true
          });
        }
      }
    }
    const mission = course.missions.find((candidate) => candidate.id === "a1-mission-phone-internet");
    const missionFormatFailures = (mission?.variants || []).flatMap((variant) => {
      const useTypes = new Set(variant.questions.filter((question) => question.phase === "use")
        .map((question) => question.type));
      return [...new Set(variant.questions
        .filter((question) => question.phase === "independent-check")
        .filter((question) => !useTypes.has(question.type) && !practicedTypes.has(question.type))
        .map((question) => question.type))];
    });
    return { documents, formatFailures, missionFormatFailures };
  });

  expect(audit.documents.map((item) => [item.lessonId, item.kind])).toEqual([
    ["a1-phone-calls", "phone-callback-note"]
  ]);
  for (const document of audit.documents) {
    expect(document.owned, document.lessonId).toBe(true);
    expect(document.authentic, document.lessonId).toBe(true);
    expect(document.rows.length, document.lessonId).toBeGreaterThanOrEqual(2);
  }
  expect(audit.formatFailures).toEqual([]);
  expect(audit.missionFormatFailures).toEqual([]);
});

test("A1 Unit 4 prerequisites and mission cover every lesson strand", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const chapter = course.chapters.find((candidate) => candidate.id === "a1");
    const unit = course.units.find((candidate) => candidate.id === "a1-questions-help");
    const lessonById = new Map(course.lessons.map((lesson) => [lesson.id, lesson]));
    const skillById = new Map(course.skills.map((skill) => [skill.id, skill]));
    const chapterOrder = new Map(chapter.lessonIds.map((lessonId, index) => [lessonId, index]));
    const lessons = unit.lessonIds.map((lessonId) => lessonById.get(lessonId)).filter(Boolean);
    const chronologyFailures = lessons.flatMap((lesson) => {
      const lessonIndex = chapterOrder.get(lesson.id);
      const sources = new Set([...(lesson.prerequisites?.lessonIds || []),
        ...(lesson.prerequisiteSkillIds || []).map((skillId) => skillById.get(skillId)?.introducedInLessonId)]
        .filter(Boolean));
      return [...sources].filter((sourceId) => {
        if (sourceId.startsWith("a0-")) return false;
        return !chapterOrder.has(sourceId) || chapterOrder.get(sourceId) >= lessonIndex;
      }).map((sourceId) => ({ lessonId: lesson.id, sourceId }));
    });
    const mission = course.missions.find((candidate) => candidate.id === "a1-mission-phone-internet");
    const represented = new Set(mission.assessmentSkillIds
      .map((skillId) => skillById.get(skillId)?.introducedInLessonId).filter(Boolean));
    return {
      lessonIds: lessons.map((lesson) => lesson.id),
      chronologyFailures,
      missionPrerequisites: mission.prerequisites.lessonIds,
      assessmentSkillCount: mission.assessmentSkillIds.length,
      missingLessons: lessons.map((lesson) => lesson.id).filter((lessonId) => !represented.has(lessonId)),
      variants: mission.variants.map((variant) => {
        const use = variant.questions.filter((question) => question.phase === "use");
        const check = variant.questions.filter((question) => question.phase === "independent-check");
        const useSkills = new Set(use.flatMap(getQuestionSkillIds));
        const checkSkills = new Set(check.flatMap(getQuestionSkillIds));
        return {
          id: variant.id,
          checkCount: check.length,
          missingUse: mission.assessmentSkillIds.filter((skillId) => !useSkills.has(skillId)),
          missingCheck: mission.assessmentSkillIds.filter((skillId) => !checkSkills.has(skillId)),
          missingHelp: check.filter((question) => (
            !question.hintUrdu || !question.explainCorrectUrdu || !question.explainWrongUrdu
          )).map((question) => question.id)
        };
      })
    };
  });

  expect(audit.chronologyFailures).toEqual([]);
  expect(audit.missionPrerequisites).toEqual(audit.lessonIds);
  expect(audit.assessmentSkillCount).toBe(6);
  expect(audit.missingLessons).toEqual([]);
  for (const variant of audit.variants) {
    expect(variant.checkCount, variant.id).toBe(6);
    expect(variant.missingUse, variant.id).toEqual([]);
    expect(variant.missingCheck, variant.id).toEqual([]);
    expect(variant.missingHelp, variant.id).toEqual([]);
  }
});

test("A1 Unit 4 modal teaching phone documents and mission fit all target widths", async ({ page }) => {
  await openCleanApp(page, { selectedChapterId: "a1" });
  await page.evaluate(() => finishLaunch());

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 }
  ]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => showLessonPreview("a1-modal-verbs"));
    await expect(page.locator(".learning-preview")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1),
      `${viewport.width}px appointment preview`).toBe(false);

    await page.evaluate(() => showLessonPreview("a1-mission-phone-internet"));
    await expect(page.locator(".learning-preview.mission-preview")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1),
      `${viewport.width}px mission preview`).toBe(false);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => showLessonPreview("a1-phone-calls"));
  await page.locator('.learning-preview [data-action="start"]').click();
  await expect(page.locator(".learning-teaching-card")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
});

test("A1 Unit 5 has three ordered plan and appointment lessons with capped complete runs", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-plans-appointments");
    const lessons = (unit?.lessonIds || [])
      .map((lessonId) => course.lessons.find((candidate) => candidate.id === lessonId))
      .filter(Boolean);
    return {
      lessonIds: lessons.map((lesson) => lesson.id),
      conceptCounts: lessons.map((lesson) => lesson.conceptIds.length),
      questionsUnitIds: course.units.find((candidate) => candidate.id === "a1-questions-help")?.lessonIds || [],
      chapterUnitIds: course.chapters.find((chapter) => chapter.id === "a1").unitIds,
      lessons: lessons.map((lesson) => ({
        id: lesson.id,
        unitLabel: lesson.unit,
        outcomeUrdu: lesson.outcomeUrdu,
        runs: lesson.learning.runs.map((run) => {
          const generated = buildLearningFirstSession(lesson, run);
          return {
            newConceptCount: run.newConceptIds.length,
            reviewOnly: run.newConceptIds.length === 0,
            phases: [...new Set(generated.map(getQuestionPhase))],
            checkCount: generated.filter((question) => getQuestionPhase(question) === "check").length
          };
        })
      }))
    };
  });

  expect(audit.lessonIds).toEqual([
    "a1-future-gaan",
    "a1-plans-invitations",
    "a1-appointments"
  ]);
  expect(audit.conceptCounts).toEqual([8, 9, 16]);
  expect(audit.chapterUnitIds.indexOf("a1-plans-appointments")).toBe(audit.chapterUnitIds.indexOf("a1-questions-help") + 1);
  for (const lessonId of audit.lessonIds) expect(audit.questionsUnitIds).not.toContain(lessonId);
  for (const lesson of audit.lessons) {
    expect(lesson.unitLabel, lesson.id).toBe("A1: منصوبے، دعوت اور ملاقات");
    expect(lesson.outcomeUrdu, lesson.id).toMatch(/[\u0600-\u06ff]/u);
    for (const run of lesson.runs) {
      expect(run.reviewOnly, lesson.id).toBe(false);
      expect(run.newConceptCount, lesson.id).toBeLessThanOrEqual(5);
      expect(run.phases, lesson.id).toEqual(["learn", "understand", "guided", "use", "check"]);
      expect(run.checkCount, lesson.id).toBeGreaterThanOrEqual(4);
      expect(run.checkCount, lesson.id).toBeLessThanOrEqual(6);
    }
  }
});

test("A1 Unit 5 Use tasks and mission variants keep authored practical provenance", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-plans-appointments");
    const lessons = (unit?.lessonIds || [])
      .map((lessonId) => course.lessons.find((candidate) => candidate.id === lessonId))
      .filter(Boolean);
    const lessonRows = lessons.map((lesson) => {
      const byId = new Map(lesson.exercises.map((question) => [question.id, question]));
      const selectedUse = lesson.learning.runs.flatMap((run) => (
        run.phases.use.exerciseIds.map((id) => byId.get(id)).filter(Boolean)
      )).filter((question) => question.scored !== false && !isInfoQuestion(question));
      return {
        id: lesson.id,
        count: selectedUse.length,
        invalid: selectedUse.filter((question) => (
          !/^a1-authored:[a-z0-9][a-z0-9:-]*$/i.test(String(question.scenarioSource || ""))
          || /daily-routine|family-people|personal-info/i.test(String(question.scenarioSource || ""))
        )).map((question) => question.id)
      };
    });
    const mission = course.missions.find((candidate) => candidate.id === "a1-plans-appointments-mission");
    return {
      lessonRows,
      variants: (mission?.variants || []).map((variant) => ({
        id: variant.id,
        useCount: variant.questions.filter((question) => question.phase === "use").length,
        checkCount: variant.questions.filter((question) => question.phase === "independent-check").length,
        invalid: variant.questions.filter((question) => (
          !/^a1-authored:plans-appointments-mission:[a-z0-9:-]+$/i
            .test(String(question.scenarioSource || ""))
        )).map((question) => question.id)
      }))
    };
  });

  for (const lesson of audit.lessonRows) {
    expect(lesson.count, lesson.id).toBeGreaterThan(0);
    expect(lesson.invalid, lesson.id).toEqual([]);
  }
  expect(audit.variants).toHaveLength(3);
  for (const variant of audit.variants) {
    expect(variant.useCount, variant.id).toBe(6);
    expect(variant.checkCount, variant.id).toBe(6);
    expect(variant.invalid, variant.id).toEqual([]);
  }
});

test("A1 Unit 5 manually teaches every new plan invitation and appointment target", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-plans-appointments");
    const conceptById = new Map(course.concepts.map((concept) => [concept.id, concept]));
    const lessons = (unit?.lessonIds || [])
      .map((lessonId) => course.lessons.find((candidate) => candidate.id === lessonId))
      .filter(Boolean);
    const dutchTokens = (value) => (
      String(value || "").toLowerCase().match(/[a-zà-ÿ][a-zà-ÿ'-]*/g) || []
    );
    return {
      concepts: lessons.flatMap((lesson) => lesson.newConceptIds.map((conceptId) => {
        const concept = conceptById.get(conceptId);
        return {
          lessonId: lesson.id,
          dutch: concept?.dutch || "",
          manual: String(concept?.guidanceSource || "").startsWith("a1-authored:"),
          pronunciation: concept?.pronunciationReview === "a1-authored-manual-v1",
          complete: [concept?.usageUrdu, concept?.usageBoundaryUrdu, concept?.commonConfusionUrdu,
            concept?.exampleDutch, concept?.exampleUrdu, concept?.pronunciationUrdu]
            .every((value) => String(value || "").trim().length > 0)
        };
      })),
      patterns: lessons.map((lesson) => {
        const pattern = course.patterns.find((candidate) => candidate.id === lesson.pattern?.id);
        const modelTokens = new Set(dutchTokens(pattern?.modelDutch));
        return {
          lessonId: lesson.id,
          id: pattern?.id || "",
          highlightOwned: dutchTokens(pattern?.highlight).every((token) => modelTokens.has(token)),
          complete: [pattern?.titleUrdu, pattern?.modelUrdu, pattern?.explanationUrdu,
            pattern?.contrastUrdu, pattern?.commonMistakeUrdu]
            .every((value) => /[\u0600-\u06ff]/u.test(String(value || "")))
        };
      })
    };
  });

  expect(audit.concepts).toHaveLength(22);
  for (const concept of audit.concepts) {
    expect(concept.manual, `${concept.lessonId}: ${concept.dutch}`).toBe(true);
    expect(concept.pronunciation, `${concept.lessonId}: ${concept.dutch}`).toBe(true);
    expect(concept.complete, `${concept.lessonId}: ${concept.dutch}`).toBe(true);
  }
  expect(audit.patterns).toHaveLength(3);
  for (const pattern of audit.patterns) {
    expect(pattern.id, pattern.lessonId).not.toBe("");
    expect(pattern.highlightOwned, pattern.lessonId).toBe(true);
    expect(pattern.complete, pattern.lessonId).toBe(true);
  }
});

test("A1 Unit 5 teaches appointment cards before document checks", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-plans-appointments");
    const lessons = (unit?.lessonIds || [])
      .map((lessonId) => course.lessons.find((candidate) => candidate.id === lessonId))
      .filter(Boolean);
    const documents = [];
    const formatFailures = [];
    const practicedTypes = new Set();
    for (const lesson of lessons) {
      const byId = new Map(lesson.exercises.map((question) => [question.id, question]));
      for (const run of lesson.learning.runs) {
        const phases = run.phases;
        const understand = phases.understand.exerciseIds.map((id) => byId.get(id)).filter(Boolean);
        const guided = phases.guidedPractice.exerciseIds.map((id) => byId.get(id)).filter(Boolean);
        const use = phases.use.exerciseIds.map((id) => byId.get(id)).filter(Boolean);
        const check = phases.independentCheck.exerciseIds.map((id) => byId.get(id)).filter(Boolean);
        const earlierTypes = new Set([...understand, ...guided, ...use].map((question) => question.type));
        for (const question of [...understand, ...guided, ...use]) practicedTypes.add(question.type);
        const newTypes = [...new Set(check.filter((question) => !earlierTypes.has(question.type))
          .map((question) => question.type))];
        if (newTypes.length) formatFailures.push({ lessonId: lesson.id, runId: run.id, newTypes });
        for (const question of understand.filter((candidate) => candidate.type === "document-choice")) {
          documents.push({
            lessonId: lesson.id,
            kind: question.document?.documentKind || "",
            rows: question.document?.rows || [],
            owned: Boolean(question.conceptIds?.length && question.skillIds?.length),
            authentic: question.authenticDocument === true
          });
        }
      }
    }
    const mission = course.missions.find((candidate) => candidate.id === "a1-plans-appointments-mission");
    const missionFormatFailures = (mission?.variants || []).flatMap((variant) => {
      const useTypes = new Set(variant.questions.filter((question) => question.phase === "use")
        .map((question) => question.type));
      return [...new Set(variant.questions
        .filter((question) => question.phase === "independent-check")
        .filter((question) => !useTypes.has(question.type) && !practicedTypes.has(question.type))
        .map((question) => question.type))];
    });
    return { documents, formatFailures, missionFormatFailures };
  });

  expect(audit.documents.map((item) => [item.lessonId, item.kind])).toEqual([
    ["a1-appointments", "appointment-confirmation-card"]
  ]);
  for (const document of audit.documents) {
    expect(document.owned, document.lessonId).toBe(true);
    expect(document.authentic, document.lessonId).toBe(true);
    expect(document.rows.length, document.lessonId).toBeGreaterThanOrEqual(2);
  }
  expect(audit.formatFailures).toEqual([]);
  expect(audit.missionFormatFailures).toEqual([]);
});

test("A1 Unit 5 prerequisites and mission cover every lesson strand", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const chapter = course.chapters.find((candidate) => candidate.id === "a1");
    const unit = course.units.find((candidate) => candidate.id === "a1-plans-appointments");
    const lessonById = new Map(course.lessons.map((lesson) => [lesson.id, lesson]));
    const skillById = new Map(course.skills.map((skill) => [skill.id, skill]));
    const chapterOrder = new Map(chapter.lessonIds.map((lessonId, index) => [lessonId, index]));
    const lessons = unit.lessonIds.map((lessonId) => lessonById.get(lessonId)).filter(Boolean);
    const chronologyFailures = lessons.flatMap((lesson) => {
      const lessonIndex = chapterOrder.get(lesson.id);
      const sources = new Set([...(lesson.prerequisites?.lessonIds || []),
        ...(lesson.prerequisiteSkillIds || []).map((skillId) => skillById.get(skillId)?.introducedInLessonId)]
        .filter(Boolean));
      return [...sources].filter((sourceId) => {
        if (sourceId.startsWith("a0-")) return false;
        return !chapterOrder.has(sourceId) || chapterOrder.get(sourceId) >= lessonIndex;
      }).map((sourceId) => ({ lessonId: lesson.id, sourceId }));
    });
    const mission = course.missions.find((candidate) => candidate.id === "a1-plans-appointments-mission");
    const represented = new Set(mission.assessmentSkillIds
      .map((skillId) => skillById.get(skillId)?.introducedInLessonId).filter(Boolean));
    return {
      lessonIds: lessons.map((lesson) => lesson.id),
      chronologyFailures,
      missionPrerequisites: mission.prerequisites.lessonIds,
      assessmentSkillCount: mission.assessmentSkillIds.length,
      missingLessons: lessons.map((lesson) => lesson.id).filter((lessonId) => !represented.has(lessonId)),
      variants: mission.variants.map((variant) => {
        const use = variant.questions.filter((question) => question.phase === "use");
        const check = variant.questions.filter((question) => question.phase === "independent-check");
        const useSkills = new Set(use.flatMap(getQuestionSkillIds));
        const checkSkills = new Set(check.flatMap(getQuestionSkillIds));
        return {
          id: variant.id,
          checkCount: check.length,
          missingUse: mission.assessmentSkillIds.filter((skillId) => !useSkills.has(skillId)),
          missingCheck: mission.assessmentSkillIds.filter((skillId) => !checkSkills.has(skillId)),
          missingHelp: check.filter((question) => (
            !question.hintUrdu || !question.explainCorrectUrdu || !question.explainWrongUrdu
          )).map((question) => question.id)
        };
      })
    };
  });

  expect(audit.chronologyFailures).toEqual([]);
  expect(audit.missionPrerequisites).toEqual(audit.lessonIds);
  expect(audit.assessmentSkillCount).toBe(6);
  expect(audit.missingLessons).toEqual([]);
  for (const variant of audit.variants) {
    expect(variant.checkCount, variant.id).toBe(6);
    expect(variant.missingUse, variant.id).toEqual([]);
    expect(variant.missingCheck, variant.id).toEqual([]);
    expect(variant.missingHelp, variant.id).toEqual([]);
  }
});

test("A1 Unit 5 plan teaching documents and mission fit all target widths", async ({ page }) => {
  await openCleanApp(page, { selectedChapterId: "a1" });
  await page.evaluate(() => finishLaunch());

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 }
  ]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => showLessonPreview("a1-appointments"));
    await expect(page.locator(".learning-preview")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1),
      `${viewport.width}px appointment preview`).toBe(false);

    await page.evaluate(() => showLessonPreview("a1-plans-appointments-mission"));
    await expect(page.locator(".learning-preview.mission-preview")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1),
      `${viewport.width}px mission preview`).toBe(false);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => showLessonPreview("a1-future-gaan"));
  await page.locator('.learning-preview [data-action="start"]').click();
  await expect(page.locator(".learning-teaching-card")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
});

test("A1 Unit 6 has five focused lessons and retires the duplicated home path node", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-home-objects");
    const lessons = unit.lessonIds.map((lessonId) => (
      course.lessons.find((candidate) => candidate.id === lessonId)
    )).filter(Boolean);
    return {
      lessonIds: lessons.map((lesson) => lesson.id),
      conceptCounts: lessons.map((lesson) => lesson.conceptIds.length),
      retiredDuplicatePresent: course.lessons.some((lesson) => lesson.id === "a1-home-neighbours"),
      foodStillHidden: lessons[0].conceptIds.map((id) => course.concepts.find((concept) => concept.id === id)?.dutch)
        .some((dutch) => ["brood", "kaas", "groente", "fruit"].includes(dutch)),
      lessons: lessons.map((lesson) => ({
        id: lesson.id,
        unitLabel: lesson.unit,
        outcomeUrdu: lesson.outcomeUrdu,
        runs: lesson.learning.runs.map((run) => {
          const generated = buildLearningFirstSession(lesson, run);
          return {
            newConceptCount: run.newConceptIds.length,
            phases: [...new Set(generated.map(getQuestionPhase))],
            checkCount: generated.filter((question) => getQuestionPhase(question) === "check").length
          };
        })
      }))
    };
  });

  expect(audit.lessonIds).toEqual([
    "a1-house-food-plurals",
    "a1-neighbour-talk",
    "a1-home-repairs",
    "a1-cleaning-house",
    "a1-house-search-extra"
  ]);
  expect(audit.conceptCounts).toEqual([9, 8, 9, 7, 10]);
  expect(audit.retiredDuplicatePresent).toBe(false);
  expect(audit.foodStillHidden).toBe(false);
  for (const lesson of audit.lessons) {
    expect(lesson.unitLabel, lesson.id).toBe("A1: گھر، پڑوسی، مرمت اور مکان");
    expect(lesson.outcomeUrdu, lesson.id).toMatch(/[\u0600-\u06ff]/u);
    for (const run of lesson.runs) {
      expect(run.newConceptCount, lesson.id).toBeGreaterThan(0);
      expect(run.newConceptCount, lesson.id).toBeLessThanOrEqual(5);
      expect(run.phases, lesson.id).toEqual(["learn", "understand", "guided", "use", "check"]);
      expect(run.checkCount, lesson.id).toBeGreaterThanOrEqual(4);
      expect(run.checkCount, lesson.id).toBeLessThanOrEqual(6);
    }
  }
});

test("A1 Unit 6 Use tasks and housing mission keep authored practical provenance", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-home-objects");
    const lessons = unit.lessonIds.map((id) => course.lessons.find((lesson) => lesson.id === id)).filter(Boolean);
    const lessonRows = lessons.map((lesson) => {
      const byId = new Map(lesson.exercises.map((question) => [question.id, question]));
      const use = lesson.learning.runs.flatMap((run) => run.phases.use.exerciseIds
        .map((id) => byId.get(id)).filter(Boolean));
      return {
        id: lesson.id,
        count: use.length,
        invalid: use.filter((question) => question.scored !== false && !isInfoQuestion(question))
          .filter((question) => !/^a1-authored:[a-z0-9][a-z0-9:-]*$/i.test(String(question.scenarioSource || "")))
          .map((question) => question.id)
      };
    });
    const mission = course.missions.find((candidate) => candidate.id === "a1-mission-house-search");
    return {
      lessonRows,
      variants: mission.variants.map((variant) => ({
        id: variant.id,
        useCount: variant.questions.filter((question) => question.phase === "use").length,
        checkCount: variant.questions.filter((question) => question.phase === "independent-check").length,
        invalid: variant.questions.filter((question) => (
          !/^a1-authored:home-neighbours-repairs-housing-mission:[a-z0-9:-]+$/i
            .test(String(question.scenarioSource || ""))
        )).map((question) => question.id)
      }))
    };
  });

  for (const lesson of audit.lessonRows) {
    expect(lesson.count, lesson.id).toBeGreaterThan(0);
    expect(lesson.invalid, lesson.id).toEqual([]);
  }
  expect(audit.variants).toHaveLength(3);
  for (const variant of audit.variants) {
    expect(variant.useCount, variant.id).toBe(6);
    expect(variant.checkCount, variant.id).toBe(6);
    expect(variant.invalid, variant.id).toEqual([]);
  }
});

test("A1 Unit 6 manually teaches every new home repair and housing target", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-home-objects");
    const conceptById = new Map(course.concepts.map((concept) => [concept.id, concept]));
    const lessons = unit.lessonIds.map((id) => course.lessons.find((lesson) => lesson.id === id)).filter(Boolean);
    const dutchTokens = (value) => String(value || "").toLowerCase().match(/[a-zà-ÿ][a-zà-ÿ'-]*/g) || [];
    return {
      concepts: lessons.flatMap((lesson) => lesson.newConceptIds.map((id) => {
        const concept = conceptById.get(id);
        return {
          lessonId: lesson.id,
          dutch: concept?.dutch || "",
          manual: String(concept?.guidanceSource || "").startsWith("a1-authored:"),
          pronunciation: concept?.pronunciationReview === "a1-authored-manual-v1",
          complete: [concept?.usageUrdu, concept?.usageBoundaryUrdu, concept?.commonConfusionUrdu,
            concept?.exampleDutch, concept?.exampleUrdu, concept?.pronunciationUrdu]
            .every((value) => String(value || "").trim().length > 0)
        };
      })),
      patterns: lessons.map((lesson) => {
        const pattern = course.patterns.find((candidate) => candidate.id === lesson.pattern?.id);
        const modelTokens = new Set(dutchTokens(pattern?.modelDutch));
        return {
          lessonId: lesson.id,
          id: pattern?.id || "",
          highlightOwned: dutchTokens(pattern?.highlight).every((token) => modelTokens.has(token)),
          complete: [pattern?.titleUrdu, pattern?.modelUrdu, pattern?.explanationUrdu,
            pattern?.contrastUrdu, pattern?.commonMistakeUrdu]
            .every((value) => /[\u0600-\u06ff]/u.test(String(value || "")))
        };
      })
    };
  });

  expect(audit.concepts).toHaveLength(36);
  for (const concept of audit.concepts) {
    expect(concept.manual, `${concept.lessonId}: ${concept.dutch}`).toBe(true);
    expect(concept.pronunciation, `${concept.lessonId}: ${concept.dutch}`).toBe(true);
    expect(concept.complete, `${concept.lessonId}: ${concept.dutch}`).toBe(true);
  }
  expect(audit.patterns).toHaveLength(5);
  for (const pattern of audit.patterns) {
    expect(pattern.id, pattern.lessonId).not.toBe("");
    expect(pattern.highlightOwned, pattern.lessonId).toBe(true);
    expect(pattern.complete, pattern.lessonId).toBe(true);
  }
});

test("A1 Unit 6 teaches a housing listing before document checks", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-home-objects");
    const lessons = unit.lessonIds.map((id) => course.lessons.find((lesson) => lesson.id === id)).filter(Boolean);
    const documents = [];
    const formatFailures = [];
    const practicedTypes = new Set();
    for (const lesson of lessons) {
      const byId = new Map(lesson.exercises.map((question) => [question.id, question]));
      for (const run of lesson.learning.runs) {
        const earlier = ["understand", "guidedPractice", "use"].flatMap((phase) => (
          run.phases[phase].exerciseIds.map((id) => byId.get(id)).filter(Boolean)
        ));
        const check = run.phases.independentCheck.exerciseIds.map((id) => byId.get(id)).filter(Boolean);
        const earlierTypes = new Set(earlier.map((question) => question.type));
        earlier.forEach((question) => practicedTypes.add(question.type));
        const newTypes = [...new Set(check.filter((question) => !earlierTypes.has(question.type))
          .map((question) => question.type))];
        if (newTypes.length) formatFailures.push({ lessonId: lesson.id, runId: run.id, newTypes });
        for (const question of earlier.filter((candidate) => candidate.type === "document-choice")) {
          documents.push({
            lessonId: lesson.id,
            kind: question.document?.documentKind || "",
            rows: question.document?.rows || [],
            owned: Boolean(question.conceptIds?.length && question.skillIds?.length),
            authentic: question.authenticDocument === true
          });
        }
      }
    }
    const mission = course.missions.find((candidate) => candidate.id === "a1-mission-house-search");
    const missionFormatFailures = mission.variants.flatMap((variant) => {
      const useTypes = new Set(variant.questions.filter((question) => question.phase === "use")
        .map((question) => question.type));
      return [...new Set(variant.questions.filter((question) => question.phase === "independent-check")
        .filter((question) => !useTypes.has(question.type) && !practicedTypes.has(question.type))
        .map((question) => question.type))];
    });
    return { documents, formatFailures, missionFormatFailures };
  });

  expect(audit.documents.map((item) => [item.lessonId, item.kind])).toEqual([
    ["a1-house-search-extra", "housing-listing-card"]
  ]);
  expect(audit.documents[0].rows.length).toBeGreaterThanOrEqual(3);
  expect(audit.documents[0].owned).toBe(true);
  expect(audit.documents[0].authentic).toBe(true);
  expect(audit.formatFailures).toEqual([]);
  expect(audit.missionFormatFailures).toEqual([]);
});

test("A1 Unit 6 prerequisites and mission cover every lesson strand", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const chapter = course.chapters.find((candidate) => candidate.id === "a1");
    const unit = course.units.find((candidate) => candidate.id === "a1-home-objects");
    const lessonById = new Map(course.lessons.map((lesson) => [lesson.id, lesson]));
    const skillById = new Map(course.skills.map((skill) => [skill.id, skill]));
    const chapterOrder = new Map(chapter.lessonIds.map((id, index) => [id, index]));
    const lessons = unit.lessonIds.map((id) => lessonById.get(id)).filter(Boolean);
    const chronologyFailures = lessons.flatMap((lesson) => {
      const sources = new Set([...(lesson.prerequisites?.lessonIds || []),
        ...(lesson.prerequisiteSkillIds || []).map((id) => skillById.get(id)?.introducedInLessonId)]
        .filter(Boolean));
      return [...sources].filter((sourceId) => !sourceId.startsWith("a0-")
        && (!chapterOrder.has(sourceId) || chapterOrder.get(sourceId) >= chapterOrder.get(lesson.id)))
        .map((sourceId) => ({ lessonId: lesson.id, sourceId }));
    });
    const mission = course.missions.find((candidate) => candidate.id === "a1-mission-house-search");
    const represented = new Set(mission.assessmentSkillIds
      .map((id) => skillById.get(id)?.introducedInLessonId).filter(Boolean));
    const conceptById = new Map(course.concepts.map((concept) => [concept.id, concept]));
    const missionConceptSources = mission.conceptIds.map((id) => ({
      id,
      introducedInLessonId: conceptById.get(id)?.introducedInLessonId || ""
    }));
    return {
      lessonIds: lessons.map((lesson) => lesson.id),
      chronologyFailures,
      missionPrerequisites: mission.prerequisites.lessonIds,
      assessmentSkillCount: mission.assessmentSkillIds.length,
      missingLessons: lessons.map((lesson) => lesson.id).filter((id) => !represented.has(id)),
      missionConceptSources,
      missionTargets: mission.conceptIds.map((id) => conceptById.get(id)?.dutch || ""),
      variants: mission.variants.map((variant) => {
        const useSkills = new Set(variant.questions.filter((question) => question.phase === "use")
          .flatMap(getQuestionSkillIds));
        const check = variant.questions.filter((question) => question.phase === "independent-check");
        const checkSkills = new Set(check.flatMap(getQuestionSkillIds));
        return {
          id: variant.id,
          missingUse: mission.assessmentSkillIds.filter((id) => !useSkills.has(id)),
          missingCheck: mission.assessmentSkillIds.filter((id) => !checkSkills.has(id)),
          missingHelp: check.filter((question) => !question.hintUrdu
            || !question.explainCorrectUrdu || !question.explainWrongUrdu).map((question) => question.id)
        };
      })
    };
  });

  expect(audit.chronologyFailures).toEqual([]);
  expect(audit.missionPrerequisites).toEqual(audit.lessonIds);
  expect(audit.assessmentSkillCount).toBe(6);
  expect(audit.missingLessons).toEqual([]);
  expect(audit.missionConceptSources.every(({ introducedInLessonId }) => (
    audit.lessonIds.includes(introducedInLessonId)
  ))).toBe(true);
  expect(audit.missionTargets).toContain("kunt u zachter zijn?");
  expect(audit.missionTargets).toContain("kunt u iemand sturen?");
  expect(audit.missionTargets).not.toContain("kunt u mij helpen?");
  expect(audit.missionTargets).not.toContain("de verwarming doet het niet");
  for (const variant of audit.variants) {
    expect(variant.missingUse, variant.id).toEqual([]);
    expect(variant.missingCheck, variant.id).toEqual([]);
    expect(variant.missingHelp, variant.id).toEqual([]);
  }
});

test("A1 Unit 6 housing teaching and mission fit phone tablet and desktop", async ({ page }) => {
  await openCleanApp(page, { selectedChapterId: "a1" });
  await page.evaluate(() => finishLaunch());

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 }
  ]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => showLessonPreview("a1-house-search-extra"));
    await expect(page.locator(".learning-preview")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1),
      `${viewport.width}px housing preview`).toBe(false);

    await page.evaluate(() => showLessonPreview("a1-mission-house-search"));
    await expect(page.locator(".learning-preview.mission-preview")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1),
      `${viewport.width}px mission preview`).toBe(false);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => showLessonPreview("a1-home-repairs"));
  await page.locator('.learning-preview [data-action="start"]').click();
  await expect(page.locator(".learning-teaching-card")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
});

test("A1 Unit 7 follows the required shopping journey with capped complete runs", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-food-shopping");
    const lessons = unit.lessonIds.map((id) => course.lessons.find((lesson) => lesson.id === id)).filter(Boolean);
    return {
      lessonIds: lessons.map((lesson) => lesson.id),
      conceptCounts: lessons.map((lesson) => lesson.conceptIds.length),
      lessons: lessons.map((lesson) => ({
        id: lesson.id, unitLabel: lesson.unit, outcomeUrdu: lesson.outcomeUrdu,
        runs: lesson.learning.runs.map((run) => {
          const generated = buildLearningFirstSession(lesson, run);
          return { newCount: run.newConceptIds.length, phases: [...new Set(generated.map(getQuestionPhase))],
            checkCount: generated.filter((question) => getQuestionPhase(question) === "check").length };
        })
      }))
    };
  });
  expect(audit.lessonIds).toEqual(["a1-supermarket", "a1-cafe-ordering", "a1-cafe-food-needs", "a1-adjective-endings",
    "a1-shopping-clothes", "a1-comparatives", "a1-shopping-returns", "a1-money-bank"]);
  expect(audit.conceptCounts).toEqual([9, 7, 7, 8, 8, 8, 8, 7]);
  for (const lesson of audit.lessons) {
    expect(lesson.unitLabel, lesson.id).toBe("A1: کھانا، خریداری، واپسی اور ادائیگی");
    expect(lesson.outcomeUrdu, lesson.id).toMatch(/[\u0600-\u06ff]/u);
    for (const run of lesson.runs) {
      expect(run.newCount, lesson.id).toBeGreaterThan(0);
      expect(run.newCount, lesson.id).toBeLessThanOrEqual(5);
      expect(run.phases, lesson.id).toEqual(["learn", "understand", "guided", "use", "check"]);
      expect(run.checkCount, lesson.id).toBeGreaterThanOrEqual(4);
      expect(run.checkCount, lesson.id).toBeLessThanOrEqual(6);
    }
  }
});

test("A1 Unit 7 Use tasks and mission variants keep authored practical provenance", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-food-shopping");
    const lessonRows = unit.lessonIds.map((id) => course.lessons.find((lesson) => lesson.id === id)).filter(Boolean)
      .map((lesson) => {
        const byId = new Map(lesson.exercises.map((question) => [question.id, question]));
        const use = lesson.learning.runs.flatMap((run) => run.phases.use.exerciseIds.map((id) => byId.get(id)).filter(Boolean));
        return { id: lesson.id, count: use.length, invalid: use.filter((question) => question.scored !== false && !isInfoQuestion(question))
          .filter((question) => !/^a1-authored:[a-z0-9][a-z0-9:-]*$/i.test(String(question.scenarioSource || "")))
          .map((question) => question.id) };
      });
    const mission = course.missions.find((candidate) => candidate.id === "a1-food-shopping-mission");
    return { lessonRows, variants: mission.variants.map((variant) => ({ id: variant.id,
      useCount: variant.questions.filter((question) => question.phase === "use").length,
      checkCount: variant.questions.filter((question) => question.phase === "independent-check").length,
      invalid: variant.questions.filter((question) => !/^a1-authored:food-shopping-returns-payment-mission:[a-z0-9:-]+$/i
        .test(String(question.scenarioSource || ""))).map((question) => question.id) })) };
  });
  for (const lesson of audit.lessonRows) { expect(lesson.count, lesson.id).toBeGreaterThan(0); expect(lesson.invalid, lesson.id).toEqual([]); }
  expect(audit.variants).toHaveLength(3);
  for (const variant of audit.variants) { expect(variant.useCount).toBe(6); expect(variant.checkCount).toBe(6); expect(variant.invalid).toEqual([]); }
});

test("A1 Unit 7 manually teaches every new shopping and payment target", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a1-food-shopping");
    const conceptById = new Map(course.concepts.map((concept) => [concept.id, concept]));
    const lessons = unit.lessonIds.map((id) => course.lessons.find((lesson) => lesson.id === id)).filter(Boolean);
    const words = (value) => String(value || "").toLowerCase().match(/[a-zà-ÿ][a-zà-ÿ'-]*/g) || [];
    return {
      concepts: lessons.flatMap((lesson) => lesson.newConceptIds.map((id) => {
        const concept = conceptById.get(id);
        return { lessonId: lesson.id, dutch: concept?.dutch || "",
          manual: String(concept?.guidanceSource || "").startsWith("a1-authored:"),
          pronunciation: concept?.pronunciationReview === "a1-authored-manual-v1",
          complete: [concept?.usageUrdu, concept?.usageBoundaryUrdu, concept?.commonConfusionUrdu,
            concept?.exampleDutch, concept?.exampleUrdu, concept?.pronunciationUrdu]
            .every((value) => String(value || "").trim().length > 0) };
      })),
      patterns: lessons.map((lesson) => {
        const pattern = course.patterns.find((candidate) => candidate.id === lesson.pattern?.id);
        const model = new Set(words(pattern?.modelDutch));
        return { lessonId: lesson.id, id: pattern?.id || "", highlightOwned: words(pattern?.highlight).every((word) => model.has(word)),
          complete: [pattern?.titleUrdu, pattern?.modelUrdu, pattern?.explanationUrdu, pattern?.contrastUrdu,
            pattern?.commonMistakeUrdu].every((value) => /[\u0600-\u06ff]/u.test(String(value || ""))) };
      })
    };
  });
  expect(audit.concepts).toHaveLength(56);
  for (const concept of audit.concepts) { expect(concept.manual, `${concept.lessonId}: ${concept.dutch}`).toBe(true);
    expect(concept.pronunciation, `${concept.lessonId}: ${concept.dutch}`).toBe(true); expect(concept.complete).toBe(true); }
  expect(audit.patterns).toHaveLength(8);
  for (const pattern of audit.patterns) { expect(pattern.id, pattern.lessonId).not.toBe(""); expect(pattern.highlightOwned).toBe(true); expect(pattern.complete).toBe(true); }
});

test("A1 Unit 7 teaches shopping lists and receipts before document checks", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE, unit = course.units.find((candidate) => candidate.id === "a1-food-shopping");
    const lessons = unit.lessonIds.map((id) => course.lessons.find((lesson) => lesson.id === id)).filter(Boolean);
    const documents = [], failures = [], practicedTypes = new Set();
    for (const lesson of lessons) {
      const byId = new Map(lesson.exercises.map((question) => [question.id, question]));
      for (const run of lesson.learning.runs) {
        const earlier = ["understand", "guidedPractice", "use"].flatMap((phase) => run.phases[phase].exerciseIds.map((id) => byId.get(id)).filter(Boolean));
        const check = run.phases.independentCheck.exerciseIds.map((id) => byId.get(id)).filter(Boolean);
        const earlierTypes = new Set(earlier.map((question) => question.type)); earlier.forEach((question) => practicedTypes.add(question.type));
        const unseen = [...new Set(check.filter((question) => !earlierTypes.has(question.type)).map((question) => question.type))];
        if (unseen.length) failures.push({ lessonId: lesson.id, unseen });
        for (const question of earlier.filter((candidate) => candidate.type === "document-choice")) documents.push({ lessonId: lesson.id,
          kind: question.document?.documentKind || "", rows: question.document?.rows || [], owned: Boolean(question.conceptIds?.length && question.skillIds?.length), authentic: question.authenticDocument === true });
      }
    }
    const mission = course.missions.find((candidate) => candidate.id === "a1-food-shopping-mission");
    const missionFailures = mission.variants.flatMap((variant) => { const useTypes = new Set(variant.questions.filter((question) => question.phase === "use").map((question) => question.type));
      return variant.questions.filter((question) => question.phase === "independent-check")
        .filter((question) => !useTypes.has(question.type) && !practicedTypes.has(question.type)).map((question) => question.type); });
    return { documents, failures, missionFailures };
  });
  expect(audit.documents.map((item) => [item.lessonId, item.kind])).toEqual([
    ["a1-supermarket", "shopping-list-price-card"], ["a1-shopping-returns", "shop-receipt-card"]
  ]);
  for (const document of audit.documents) { expect(document.rows.length).toBeGreaterThanOrEqual(3); expect(document.owned).toBe(true); expect(document.authentic).toBe(true); }
  expect(audit.failures).toEqual([]); expect(audit.missionFailures).toEqual([]);
});

test("A1 Unit 7 prerequisites and mission cover every lesson strand", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE, chapter = course.chapters.find((candidate) => candidate.id === "a1"),
      unit = course.units.find((candidate) => candidate.id === "a1-food-shopping"), lessonById = new Map(course.lessons.map((lesson) => [lesson.id, lesson])),
      skillById = new Map(course.skills.map((skill) => [skill.id, skill])), order = new Map(chapter.lessonIds.map((id, index) => [id, index]));
    const lessons = unit.lessonIds.map((id) => lessonById.get(id)).filter(Boolean);
    const chronologyFailures = lessons.flatMap((lesson) => [...new Set([...(lesson.prerequisites?.lessonIds || []),
      ...(lesson.prerequisiteSkillIds || []).map((id) => skillById.get(id)?.introducedInLessonId)].filter(Boolean))]
      .filter((sourceId) => !sourceId.startsWith("a0-") && (!order.has(sourceId) || order.get(sourceId) >= order.get(lesson.id)))
      .map((sourceId) => ({ lessonId: lesson.id, sourceId })));
    const mission = course.missions.find((candidate) => candidate.id === "a1-food-shopping-mission"), represented = new Set(mission.assessmentSkillIds.map((id) => skillById.get(id)?.introducedInLessonId).filter(Boolean));
    return { lessonIds: lessons.map((lesson) => lesson.id), chronologyFailures, missionPrerequisites: mission.prerequisites.lessonIds,
      skillCount: mission.assessmentSkillIds.length, missingLessons: lessons.map((lesson) => lesson.id).filter((id) => !represented.has(id)),
      variants: mission.variants.map((variant) => { const use = new Set(variant.questions.filter((question) => question.phase === "use").flatMap(getQuestionSkillIds));
        const checkQuestions = variant.questions.filter((question) => question.phase === "independent-check"), check = new Set(checkQuestions.flatMap(getQuestionSkillIds));
        return { missingUse: mission.assessmentSkillIds.filter((id) => !use.has(id)), missingCheck: mission.assessmentSkillIds.filter((id) => !check.has(id)),
          missingHelp: checkQuestions.filter((question) => !question.hintUrdu || !question.explainCorrectUrdu || !question.explainWrongUrdu).map((question) => question.id) }; }) };
  });
  expect(audit.chronologyFailures).toEqual([]); expect(audit.missionPrerequisites).toEqual(audit.lessonIds); expect(audit.skillCount).toBe(8); expect(audit.missingLessons).toEqual([]);
  for (const variant of audit.variants) { expect(variant.missingUse).toEqual([]); expect(variant.missingCheck).toEqual([]); expect(variant.missingHelp).toEqual([]); }
});

test("A1 Unit 7 documents teaching and mission fit phone tablet and desktop", async ({ page }) => {
  await openCleanApp(page, { selectedChapterId: "a1" }); await page.evaluate(() => finishLaunch());
  for (const viewport of [{ width:390, height:844 }, { width:768, height:1024 }, { width:1440, height:900 }]) {
    await page.setViewportSize(viewport); await page.evaluate(() => showLessonPreview("a1-shopping-returns")); await expect(page.locator(".learning-preview")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), `${viewport.width}px return preview`).toBe(false);
    await page.evaluate(() => showLessonPreview("a1-food-shopping-mission")); await expect(page.locator(".learning-preview.mission-preview")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), `${viewport.width}px mission preview`).toBe(false);
  }
  await page.setViewportSize({ width:390, height:844 }); await page.evaluate(() => showLessonPreview("a1-cafe-food-needs"));
  await page.locator('.learning-preview [data-action="start"]').click(); await expect(page.locator(".learning-teaching-card")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
});

test("A1 Unit 8 has five focused town lessons and retires duplicate transport nodes", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE, unit = course.units.find((candidate) => candidate.id === "a1-going-out-transport");
    const lessons = unit.lessonIds.map((id) => course.lessons.find((lesson) => lesson.id === id)).filter(Boolean);
    return { lessonIds: lessons.map((lesson) => lesson.id), conceptCounts: lessons.map((lesson) => lesson.conceptIds.length),
      retired: ["a1-shopping-transport", "a1-bus-train-extra"].filter((id) => course.lessons.some((lesson) => lesson.id === id)),
      lessons: lessons.map((lesson) => ({ id:lesson.id, unitLabel:lesson.unit, outcomeUrdu:lesson.outcomeUrdu,
        runs:lesson.learning.runs.map((run) => { const generated=buildLearningFirstSession(lesson,run); return { count:run.newConceptIds.length,
          phases:[...new Set(generated.map(getQuestionPhase))], checks:generated.filter((question)=>getQuestionPhase(question)==="check").length }; }) })) };
  });
  expect(audit.lessonIds).toEqual(["a1-public-transport","a1-directions-town","a1-post-parcel-extra","a1-library-community","a1-safety-rules"]);
  expect(audit.conceptCounts).toEqual([10,11,8,8,8]); expect(audit.retired).toEqual([]);
  for (const lesson of audit.lessons) { expect(lesson.unitLabel,lesson.id).toBe("A1: سفر، شہر کی جگہیں اور حفاظت"); expect(lesson.outcomeUrdu).toMatch(/[\u0600-\u06ff]/u);
    for (const run of lesson.runs) { expect(run.count).toBeGreaterThan(0); expect(run.count).toBeLessThanOrEqual(5);
      expect(run.phases).toEqual(["learn","understand","guided","use","check"]); expect(run.checks).toBeGreaterThanOrEqual(4); expect(run.checks).toBeLessThanOrEqual(6); } }
});

test("A1 Unit 8 Use tasks and connected town mission keep authored provenance", async ({ page }) => {
  await openCleanApp(page);
  const audit=await page.evaluate(()=>{const course=window.NEDERURDU_COURSE,unit=course.units.find((candidate)=>candidate.id==="a1-going-out-transport");
    const lessonRows=unit.lessonIds.map((id)=>course.lessons.find((lesson)=>lesson.id===id)).filter(Boolean).map((lesson)=>{const byId=new Map(lesson.exercises.map((question)=>[question.id,question]));
      const use=lesson.learning.runs.flatMap((run)=>run.phases.use.exerciseIds.map((id)=>byId.get(id)).filter(Boolean));return{id:lesson.id,count:use.length,
        invalid:use.filter((question)=>question.scored!==false&&!isInfoQuestion(question)).filter((question)=>!/^a1-authored:[a-z0-9][a-z0-9:-]*$/i.test(String(question.scenarioSource||""))).map((question)=>question.id)};});
    const mission=course.missions.find((candidate)=>candidate.id==="a1-mission-post-parcel");return{lessonRows,variants:mission.variants.map((variant)=>({id:variant.id,
      use:variant.questions.filter((question)=>question.phase==="use").length,check:variant.questions.filter((question)=>question.phase==="independent-check").length,
      invalid:variant.questions.filter((question)=>!/^a1-authored:town-transport-parcel-library-safety-mission:[a-z0-9:-]+$/i.test(String(question.scenarioSource||""))).map((question)=>question.id)}))};});
  for(const lesson of audit.lessonRows){expect(lesson.count,lesson.id).toBeGreaterThan(0);expect(lesson.invalid,lesson.id).toEqual([]);}expect(audit.variants).toHaveLength(3);
  for(const variant of audit.variants){expect(variant.use).toBe(6);expect(variant.check).toBe(6);expect(variant.invalid).toEqual([]);}
});

test("A1 Unit 8 manually teaches every new travel town and safety target", async ({ page }) => {
  await openCleanApp(page);
  const audit=await page.evaluate(()=>{const course=window.NEDERURDU_COURSE,unit=course.units.find((candidate)=>candidate.id==="a1-going-out-transport"),conceptById=new Map(course.concepts.map((concept)=>[concept.id,concept]));
    const lessons=unit.lessonIds.map((id)=>course.lessons.find((lesson)=>lesson.id===id)).filter(Boolean),words=(value)=>String(value||"").toLowerCase().match(/[a-zà-ÿ][a-zà-ÿ'-]*/g)||[];
    return{concepts:lessons.flatMap((lesson)=>lesson.newConceptIds.map((id)=>{const concept=conceptById.get(id);return{lessonId:lesson.id,dutch:concept?.dutch||"",
      manual:String(concept?.guidanceSource||"").startsWith("a1-authored:"),pronunciation:concept?.pronunciationReview==="a1-authored-manual-v1",
      complete:[concept?.usageUrdu,concept?.usageBoundaryUrdu,concept?.commonConfusionUrdu,concept?.exampleDutch,concept?.exampleUrdu,concept?.pronunciationUrdu].every((value)=>String(value||"").trim())};})),
      patterns:lessons.map((lesson)=>{const pattern=course.patterns.find((candidate)=>candidate.id===lesson.pattern?.id),model=new Set(words(pattern?.modelDutch));return{id:pattern?.id||"",lessonId:lesson.id,
        owned:words(pattern?.highlight).every((word)=>model.has(word)),complete:[pattern?.titleUrdu,pattern?.modelUrdu,pattern?.explanationUrdu,pattern?.contrastUrdu,pattern?.commonMistakeUrdu].every((value)=>/[\u0600-\u06ff]/u.test(String(value||"")))};})};});
  expect(audit.concepts).toHaveLength(44);for(const concept of audit.concepts){expect(concept.manual,`${concept.lessonId}: ${concept.dutch}`).toBe(true);expect(concept.pronunciation).toBe(true);expect(concept.complete).toBeTruthy();}
  expect(audit.patterns).toHaveLength(5);for(const pattern of audit.patterns){expect(pattern.id).not.toBe("");expect(pattern.owned).toBe(true);expect(pattern.complete).toBe(true);}
});

test("A1 Unit 8 teaches boards notices hours and signs before document checks", async ({ page }) => {
  await openCleanApp(page);
  const audit=await page.evaluate(()=>{const course=window.NEDERURDU_COURSE,unit=course.units.find((candidate)=>candidate.id==="a1-going-out-transport"),documents=[],failures=[],practiced=new Set();
    for(const lesson of unit.lessonIds.map((id)=>course.lessons.find((candidate)=>candidate.id===id)).filter(Boolean)){const byId=new Map(lesson.exercises.map((question)=>[question.id,question]));
      for(const run of lesson.learning.runs){const earlier=["understand","guidedPractice","use"].flatMap((phase)=>run.phases[phase].exerciseIds.map((id)=>byId.get(id)).filter(Boolean)),check=run.phases.independentCheck.exerciseIds.map((id)=>byId.get(id)).filter(Boolean),types=new Set(earlier.map((question)=>question.type));earlier.forEach((question)=>practiced.add(question.type));
        const unseen=[...new Set(check.filter((question)=>!types.has(question.type)).map((question)=>question.type))];if(unseen.length)failures.push({lessonId:lesson.id,unseen});
        for(const question of earlier.filter((candidate)=>candidate.type==="document-choice"))documents.push({lessonId:lesson.id,kind:question.document?.documentKind||"",rows:question.document?.rows||[],owned:Boolean(question.conceptIds?.length&&question.skillIds?.length),authentic:question.authenticDocument===true});}}
    const mission=course.missions.find((candidate)=>candidate.id==="a1-mission-post-parcel"),missionFailures=mission.variants.flatMap((variant)=>{const use=new Set(variant.questions.filter((question)=>question.phase==="use").map((question)=>question.type));return variant.questions.filter((question)=>question.phase==="independent-check").filter((question)=>!use.has(question.type)&&!practiced.has(question.type)).map((question)=>question.type);});
    return{documents,failures,missionFailures};});
  expect(audit.documents.map((item)=>[item.lessonId,item.kind])).toEqual([["a1-public-transport","departure-board"],["a1-post-parcel-extra","parcel-pickup-notice"],["a1-library-community","opening-hours-card"],["a1-safety-rules","public-safety-signs"]]);
  for(const doc of audit.documents){expect(doc.rows.length).toBeGreaterThanOrEqual(3);expect(doc.owned).toBe(true);expect(doc.authentic).toBe(true);}expect(audit.failures).toEqual([]);expect(audit.missionFailures).toEqual([]);
});

test("A1 Unit 8 prerequisites and mission cover every focused lesson", async ({ page }) => {
  await openCleanApp(page);
  const audit=await page.evaluate(()=>{const course=window.NEDERURDU_COURSE,chapter=course.chapters.find((candidate)=>candidate.id==="a1"),unit=course.units.find((candidate)=>candidate.id==="a1-going-out-transport"),lessonById=new Map(course.lessons.map((lesson)=>[lesson.id,lesson])),skillById=new Map(course.skills.map((skill)=>[skill.id,skill])),order=new Map(chapter.lessonIds.map((id,index)=>[id,index]));
    const lessons=unit.lessonIds.map((id)=>lessonById.get(id)).filter(Boolean),chronology=lessons.flatMap((lesson)=>[...new Set([...(lesson.prerequisites?.lessonIds||[]),...(lesson.prerequisiteSkillIds||[]).map((id)=>skillById.get(id)?.introducedInLessonId)].filter(Boolean))].filter((source)=>!source.startsWith("a0-")&&(!order.has(source)||order.get(source)>=order.get(lesson.id))).map((source)=>({lessonId:lesson.id,source})));
    const mission=course.missions.find((candidate)=>candidate.id==="a1-mission-post-parcel"),represented=new Set(mission.assessmentSkillIds.map((id)=>skillById.get(id)?.introducedInLessonId).filter(Boolean));return{lessonIds:lessons.map((lesson)=>lesson.id),chronology,missionPrerequisites:mission.prerequisites.lessonIds,skillCount:mission.assessmentSkillIds.length,
      missingLessons:lessons.map((lesson)=>lesson.id).filter((id)=>!represented.has(id)),variants:mission.variants.map((variant)=>{const use=new Set(variant.questions.filter((question)=>question.phase==="use").flatMap(getQuestionSkillIds)),checks=variant.questions.filter((question)=>question.phase==="independent-check"),check=new Set(checks.flatMap(getQuestionSkillIds));return{missingUse:mission.assessmentSkillIds.filter((id)=>!use.has(id)),missingCheck:mission.assessmentSkillIds.filter((id)=>!check.has(id)),missingHelp:checks.filter((question)=>!question.hintUrdu||!question.explainCorrectUrdu||!question.explainWrongUrdu).map((question)=>question.id)};})};});
  expect(audit.chronology).toEqual([]);expect(audit.missionPrerequisites).toEqual(audit.lessonIds);expect(audit.skillCount).toBe(6);expect(audit.missingLessons).toEqual([]);for(const variant of audit.variants){expect(variant.missingUse).toEqual([]);expect(variant.missingCheck).toEqual([]);expect(variant.missingHelp).toEqual([]);}
});

test("A1 Unit 8 travel documents teaching and mission fit all target widths", async ({ page }) => {
  await openCleanApp(page,{selectedChapterId:"a1"});await page.evaluate(()=>finishLaunch());for(const viewport of [{width:390,height:844},{width:768,height:1024},{width:1440,height:900}]){await page.setViewportSize(viewport);
    await page.evaluate(()=>showLessonPreview("a1-post-parcel-extra"));await expect(page.locator(".learning-preview")).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1),`${viewport.width}px parcel preview`).toBe(false);
    await page.evaluate(()=>showLessonPreview("a1-mission-post-parcel"));await expect(page.locator(".learning-preview.mission-preview")).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1),`${viewport.width}px mission preview`).toBe(false);}
  await page.setViewportSize({width:390,height:844});await page.evaluate(()=>showLessonPreview("a1-public-transport"));await page.locator('.learning-preview [data-action="start"]').click();await expect(page.locator(".learning-teaching-card")).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1)).toBe(false);
});

test("A1 Unit 9 has three focused health lessons and retires the mixed duplicate", async ({ page }) => {
  await openCleanApp(page);const audit=await page.evaluate(()=>{const course=window.NEDERURDU_COURSE,unit=course.units.find((item)=>item.id==="a1-body-health"),lessons=unit.lessonIds.map((id)=>course.lessons.find((item)=>item.id===id)).filter(Boolean);
    return{ids:lessons.map((lesson)=>lesson.id),retired:course.lessons.some((lesson)=>lesson.id==="a1-health-pharmacy"),lessons:lessons.map((lesson)=>({id:lesson.id,label:lesson.unit,outcome:lesson.outcomeUrdu,runs:lesson.learning.runs.map((run)=>{const generated=buildLearningFirstSession(lesson,run);return{count:run.newConceptIds.length,phases:[...new Set(generated.map(getQuestionPhase))],checks:generated.filter((question)=>getQuestionPhase(question)==="check").length};})}))};});
  expect(audit.ids).toEqual(["a1-health-appointments","a1-feelings-reflexive","a1-doctor-symptoms","a1-pharmacy-medicine"]);expect(audit.retired).toBe(false);for(const lesson of audit.lessons){expect(lesson.label).toBe("A1: ڈاکٹر، علامات اور دوا");expect(lesson.outcome).toMatch(/[\u0600-\u06ff]/u);for(const run of lesson.runs){expect(run.count).toBeGreaterThan(0);expect(run.count).toBeLessThanOrEqual(5);expect(run.phases).toEqual(["learn","understand","guided","use","check"]);expect(run.checks).toBeGreaterThanOrEqual(4);expect(run.checks).toBeLessThanOrEqual(6);}}
});

test("A1 Unit 9 Use tasks and doctor mission keep authored provenance", async ({ page }) => {
  await openCleanApp(page);const audit=await page.evaluate(()=>{const course=window.NEDERURDU_COURSE,unit=course.units.find((item)=>item.id==="a1-body-health"),lessons=unit.lessonIds.map((id)=>course.lessons.find((item)=>item.id===id)).filter(Boolean).map((lesson)=>{const byId=new Map(lesson.exercises.map((question)=>[question.id,question])),use=lesson.learning.runs.flatMap((run)=>run.phases.use.exerciseIds.map((id)=>byId.get(id)).filter(Boolean));return{id:lesson.id,invalid:use.filter((question)=>question.scored!==false&&!isInfoQuestion(question)&&!/^a1-authored:[a-z0-9][a-z0-9:-]*$/i.test(String(question.scenarioSource||""))).map((question)=>question.id)};});const mission=course.missions.find((item)=>item.id==="a1-mission-doctor");return{lessons,variants:mission.variants.map((variant)=>({use:variant.questions.filter((question)=>question.phase==="use").length,check:variant.questions.filter((question)=>question.phase==="independent-check").length,invalid:variant.questions.filter((question)=>!/^a1-authored:doctor-symptoms-medicine-mission:[a-z0-9:-]+$/i.test(String(question.scenarioSource||""))).map((question)=>question.id)}))};});
  for(const lesson of audit.lessons)expect(lesson.invalid,lesson.id).toEqual([]);expect(audit.variants).toHaveLength(3);for(const variant of audit.variants){expect(variant.use).toBe(6);expect(variant.check).toBe(6);expect(variant.invalid).toEqual([]);}
});

test("A1 Unit 9 manually teaches every new appointment symptom and medicine target", async ({ page }) => {
  await openCleanApp(page);const audit=await page.evaluate(()=>{const course=window.NEDERURDU_COURSE,unit=course.units.find((item)=>item.id==="a1-body-health"),conceptById=new Map(course.concepts.map((concept)=>[concept.id,concept])),lessons=unit.lessonIds.map((id)=>course.lessons.find((item)=>item.id===id)).filter(Boolean);return{concepts:lessons.flatMap((lesson)=>lesson.newConceptIds.map((id)=>{const concept=conceptById.get(id);return{lessonId:lesson.id,dutch:concept?.dutch,manual:String(concept?.guidanceSource||"").startsWith("a1-authored:"),pronunciation:concept?.pronunciationReview==="a1-authored-manual-v1",complete:[concept?.usageUrdu,concept?.usageBoundaryUrdu,concept?.commonConfusionUrdu,concept?.exampleDutch,concept?.exampleUrdu,concept?.pronunciationUrdu].every((value)=>String(value||"").trim())};})),patterns:lessons.map((lesson)=>course.patterns.find((pattern)=>pattern.id===lesson.pattern?.id)).map((pattern)=>({id:pattern?.id,complete:[pattern?.titleUrdu,pattern?.modelUrdu,pattern?.explanationUrdu,pattern?.contrastUrdu,pattern?.commonMistakeUrdu].every((value)=>/[\u0600-\u06ff]/u.test(String(value||"")))}))};});
  expect(audit.concepts).toHaveLength(33);for(const concept of audit.concepts){expect(concept.manual,`${concept.lessonId}: ${concept.dutch}`).toBe(true);expect(concept.pronunciation).toBe(true);expect(concept.complete).toBe(true);}expect(audit.patterns).toHaveLength(4);for(const pattern of audit.patterns){expect(pattern.id).toBeTruthy();expect(pattern.complete).toBe(true);}
});

test("A1 Unit 9 teaches appointment and medicine documents before checks", async ({ page }) => {
  await openCleanApp(page);const audit=await page.evaluate(()=>{const course=window.NEDERURDU_COURSE,unit=course.units.find((item)=>item.id==="a1-body-health"),docs=[],failures=[];for(const lesson of unit.lessonIds.map((id)=>course.lessons.find((item)=>item.id===id)).filter(Boolean)){const byId=new Map(lesson.exercises.map((question)=>[question.id,question]));for(const run of lesson.learning.runs){const earlier=["understand","guidedPractice","use"].flatMap((phase)=>run.phases[phase].exerciseIds.map((id)=>byId.get(id)).filter(Boolean)),types=new Set(earlier.map((question)=>question.type)),check=run.phases.independentCheck.exerciseIds.map((id)=>byId.get(id)).filter(Boolean);if(check.some((question)=>!types.has(question.type)))failures.push(lesson.id);for(const question of earlier.filter((item)=>item.type==="document-choice"))docs.push([lesson.id,question.document?.documentKind,question.authenticDocument,question.document?.rows?.length]);}}return{docs,failures};});
  expect(audit.docs).toEqual([["a1-health-appointments","doctor-appointment-card",true,3],["a1-pharmacy-medicine","medicine-label",true,3],...Array(4).fill(["a1-pharmacy-medicine","pharmacy-label",true,5])]);expect(audit.failures).toEqual([]);
});

test("A1 Unit 9 prerequisites and mission cover all three health lessons", async ({ page }) => {
  await openCleanApp(page);const audit=await page.evaluate(()=>{const course=window.NEDERURDU_COURSE,chapter=course.chapters.find((item)=>item.id==="a1"),unit=course.units.find((item)=>item.id==="a1-body-health"),lessonById=new Map(course.lessons.map((lesson)=>[lesson.id,lesson])),skillById=new Map(course.skills.map((skill)=>[skill.id,skill])),order=new Map(chapter.lessonIds.map((id,index)=>[id,index])),lessons=unit.lessonIds.map((id)=>lessonById.get(id)).filter(Boolean);const chronology=lessons.flatMap((lesson)=>[...new Set([...(lesson.prerequisites?.lessonIds||[]),...(lesson.prerequisiteSkillIds||[]).map((id)=>skillById.get(id)?.introducedInLessonId)].filter(Boolean))].filter((source)=>!source.startsWith("a0-")&&(!order.has(source)||order.get(source)>=order.get(lesson.id))).map((source)=>({lesson:lesson.id,source}))),mission=course.missions.find((item)=>item.id==="a1-mission-doctor"),represented=new Set(mission.assessmentSkillIds.map((id)=>skillById.get(id)?.introducedInLessonId).filter(Boolean));return{ids:lessons.map((lesson)=>lesson.id),chronology,prerequisites:mission.prerequisites.lessonIds,skills:mission.assessmentSkillIds.length,missing:lessons.map((lesson)=>lesson.id).filter((id)=>!represented.has(id)),variants:mission.variants.map((variant)=>{const use=new Set(variant.questions.filter((question)=>question.phase==="use").flatMap(getQuestionSkillIds)),checks=variant.questions.filter((question)=>question.phase==="independent-check"),check=new Set(checks.flatMap(getQuestionSkillIds));return{use:mission.assessmentSkillIds.filter((id)=>!use.has(id)),check:mission.assessmentSkillIds.filter((id)=>!check.has(id)),help:checks.filter((question)=>!question.hintUrdu||!question.explainCorrectUrdu||!question.explainWrongUrdu).map((question)=>question.id)};})};});
  expect(audit.chronology).toEqual([]);expect(audit.prerequisites).toEqual(audit.ids);expect(audit.skills).toBe(6);expect(audit.missing).toEqual([]);for(const variant of audit.variants){expect(variant.use).toEqual([]);expect(variant.check).toEqual([]);expect(variant.help).toEqual([]);}
});

test("A1 Unit 9 health documents teaching and mission fit all target widths", async ({ page }) => {
  await openCleanApp(page,{selectedChapterId:"a1"});await page.evaluate(()=>finishLaunch());for(const viewport of [{width:390,height:844},{width:768,height:1024},{width:1440,height:900}]){await page.setViewportSize(viewport);await page.evaluate(()=>showLessonPreview("a1-pharmacy-medicine"));await expect(page.locator(".learning-preview")).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1)).toBe(false);await page.evaluate(()=>showLessonPreview("a1-mission-doctor"));await expect(page.locator(".learning-preview.mission-preview")).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1)).toBe(false);}await page.setViewportSize({width:390,height:844});await page.evaluate(()=>showLessonPreview("a1-health-appointments"));await page.locator('.learning-preview [data-action="start"]').click();await expect(page.locator(".learning-teaching-card")).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1)).toBe(false);
});

test("A1 Unit 10 follows past, perfect, message, absence, school and work order", async ({ page }) => {
  await openCleanApp(page);const audit=await page.evaluate(()=>{const course=window.NEDERURDU_COURSE,unit=course.units.find((item)=>item.id==="a1-work-school-messages"),lessons=unit.lessonIds.map((id)=>course.lessons.find((item)=>item.id===id)).filter(Boolean);return{ids:lessons.map((lesson)=>lesson.id),retired:course.lessons.some((lesson)=>lesson.id==="a1-daily-review-two"),lessons:lessons.map((lesson)=>({id:lesson.id,label:lesson.unit,outcome:lesson.outcomeUrdu,runs:lesson.learning.runs.map((run)=>{const generated=buildLearningFirstSession(lesson,run);return{count:run.newConceptIds.length,phases:[...new Set(generated.map(getQuestionPhase))],checks:generated.filter((question)=>getQuestionPhase(question)==="check").length};})}))};});
  expect(audit.ids).toEqual(["a1-past-was-had","a1-perfect-intro","a1-short-messages","a1-work-school-messages","a1-school-contact","a1-work-schedule"]);expect(audit.retired).toBe(false);for(const lesson of audit.lessons){expect(lesson.label).toBe("A1: پیغام، اسکول اور کام");expect(lesson.outcome).toMatch(/[\u0600-\u06ff]/u);for(const run of lesson.runs){expect(run.count).toBeGreaterThan(0);expect(run.count).toBeLessThanOrEqual(5);expect(run.phases).toEqual(["learn","understand","guided","use","check"]);expect(run.checks).toBeGreaterThanOrEqual(4);expect(run.checks).toBeLessThanOrEqual(6);}}
});

test("A1 Unit 10 Use tasks and school work mission keep authored provenance", async ({ page }) => {
  await openCleanApp(page);const audit=await page.evaluate(()=>{const course=window.NEDERURDU_COURSE,unit=course.units.find((item)=>item.id==="a1-work-school-messages"),lessons=unit.lessonIds.map((id)=>course.lessons.find((item)=>item.id===id)).filter(Boolean).map((lesson)=>{const byId=new Map(lesson.exercises.map((question)=>[question.id,question])),use=lesson.learning.runs.flatMap((run)=>run.phases.use.exerciseIds.map((id)=>byId.get(id)).filter(Boolean));return{id:lesson.id,invalid:use.filter((question)=>question.scored!==false&&!isInfoQuestion(question)&&!/^a1-authored:[a-z0-9][a-z0-9:-]*$/i.test(String(question.scenarioSource||""))).map((question)=>question.id)};});const mission=course.missions.find((item)=>item.id==="a1-mission-school-day");return{lessons,completion:mission.completionCheck===true,variants:mission.variants.map((variant)=>({use:variant.questions.filter((question)=>question.phase==="use").length,check:variant.questions.filter((question)=>question.phase==="independent-check").length,invalid:variant.questions.filter((question)=>!/^a1-authored:work-school-message-mission:[a-z0-9:-]+$/i.test(String(question.scenarioSource||""))).map((question)=>question.id)}))};});
  for(const lesson of audit.lessons)expect(lesson.invalid,lesson.id).toEqual([]);expect(audit.completion).toBe(false);expect(audit.variants).toHaveLength(3);for(const variant of audit.variants){expect(variant.use).toBe(6);expect(variant.check).toBe(6);expect(variant.invalid).toEqual([]);}
});

test("A1 Unit 10 manually teaches every new past message school and work target", async ({ page }) => {
  await openCleanApp(page);const audit=await page.evaluate(()=>{const course=window.NEDERURDU_COURSE,unit=course.units.find((item)=>item.id==="a1-work-school-messages"),conceptById=new Map(course.concepts.map((concept)=>[concept.id,concept])),lessons=unit.lessonIds.map((id)=>course.lessons.find((item)=>item.id===id)).filter(Boolean);return{concepts:lessons.flatMap((lesson)=>lesson.newConceptIds.map((id)=>{const concept=conceptById.get(id);return{lessonId:lesson.id,dutch:concept?.dutch,manual:String(concept?.guidanceSource||"").startsWith("a1-authored:"),pronunciation:concept?.pronunciationReview==="a1-authored-manual-v1",complete:[concept?.usageUrdu,concept?.usageBoundaryUrdu,concept?.commonConfusionUrdu,concept?.exampleDutch,concept?.exampleUrdu,concept?.pronunciationUrdu].every((value)=>String(value||"").trim())};})),patterns:lessons.map((lesson)=>course.patterns.find((pattern)=>pattern.id===lesson.pattern?.id)).map((pattern)=>({id:pattern?.id,complete:[pattern?.titleUrdu,pattern?.modelUrdu,pattern?.explanationUrdu,pattern?.contrastUrdu,pattern?.commonMistakeUrdu].every((value)=>/[\u0600-\u06ff]/u.test(String(value||"")))}))};});
  expect(audit.concepts).toHaveLength(53);for(const concept of audit.concepts){expect(concept.manual,`${concept.lessonId}: ${concept.dutch}`).toBe(true);expect(concept.pronunciation).toBe(true);expect(concept.complete).toBe(true);}expect(audit.patterns).toHaveLength(6);for(const pattern of audit.patterns){expect(pattern.id).toBeTruthy();expect(pattern.complete).toBe(true);}
});

test("A1 Unit 10 teaches message notice and roster documents before checks", async ({ page }) => {
  await openCleanApp(page);const audit=await page.evaluate(()=>{const course=window.NEDERURDU_COURSE,unit=course.units.find((item)=>item.id==="a1-work-school-messages"),docs=[],failures=[];for(const lesson of unit.lessonIds.map((id)=>course.lessons.find((item)=>item.id===id)).filter(Boolean)){const byId=new Map(lesson.exercises.map((question)=>[question.id,question]));for(const run of lesson.learning.runs){const earlier=["understand","guidedPractice","use"].flatMap((phase)=>run.phases[phase].exerciseIds.map((id)=>byId.get(id)).filter(Boolean)),types=new Set(earlier.map((question)=>question.type)),check=run.phases.independentCheck.exerciseIds.map((id)=>byId.get(id)).filter(Boolean);if(check.some((question)=>!types.has(question.type)))failures.push(lesson.id);for(const question of earlier.filter((item)=>item.type==="document-choice"))docs.push([lesson.id,question.document?.documentKind,question.authenticDocument,question.document?.rows?.length]);}}return{docs,failures};});
  expect(audit.docs).toEqual([["a1-short-messages","short-message-card",true,3],["a1-school-contact","school-app-notice",true,3],["a1-work-schedule","work-roster-card",true,3]]);expect(audit.failures).toEqual([]);
});

test("A1 Unit 10 prerequisites and mission cover all six lesson strands", async ({ page }) => {
  await openCleanApp(page);const audit=await page.evaluate(()=>{const course=window.NEDERURDU_COURSE,chapter=course.chapters.find((item)=>item.id==="a1"),unit=course.units.find((item)=>item.id==="a1-work-school-messages"),lessonById=new Map(course.lessons.map((lesson)=>[lesson.id,lesson])),skillById=new Map(course.skills.map((skill)=>[skill.id,skill])),order=new Map(chapter.lessonIds.map((id,index)=>[id,index])),lessons=unit.lessonIds.map((id)=>lessonById.get(id)).filter(Boolean);const chronology=lessons.flatMap((lesson)=>[...new Set([...(lesson.prerequisites?.lessonIds||[]),...(lesson.prerequisiteSkillIds||[]).map((id)=>skillById.get(id)?.introducedInLessonId)].filter(Boolean))].filter((source)=>!source.startsWith("a0-")&&(!order.has(source)||order.get(source)>=order.get(lesson.id))).map((source)=>({lesson:lesson.id,source}))),mission=course.missions.find((item)=>item.id==="a1-mission-school-day"),represented=new Set(mission.assessmentSkillIds.map((id)=>skillById.get(id)?.introducedInLessonId).filter(Boolean));return{ids:lessons.map((lesson)=>lesson.id),chronology,prerequisites:mission.prerequisites.lessonIds,skills:mission.assessmentSkillIds.length,missing:lessons.map((lesson)=>lesson.id).filter((id)=>!represented.has(id)),variants:mission.variants.map((variant)=>{const use=new Set(variant.questions.filter((question)=>question.phase==="use").flatMap(getQuestionSkillIds)),checks=variant.questions.filter((question)=>question.phase==="independent-check"),check=new Set(checks.flatMap(getQuestionSkillIds));return{use:mission.assessmentSkillIds.filter((id)=>!use.has(id)),check:mission.assessmentSkillIds.filter((id)=>!check.has(id)),help:checks.filter((question)=>!question.hintUrdu||!question.explainCorrectUrdu||!question.explainWrongUrdu).map((question)=>question.id)};})};});
  expect(audit.chronology).toEqual([]);expect(audit.prerequisites).toEqual(audit.ids);expect(audit.skills).toBe(6);expect(audit.missing).toEqual([]);for(const variant of audit.variants){expect(variant.use).toEqual([]);expect(variant.check).toEqual([]);expect(variant.help).toEqual([]);}
});

test("A1 Unit 10 message teaching and mission fit all target widths", async ({ page }) => {
  await openCleanApp(page,{selectedChapterId:"a1"});await page.evaluate(()=>finishLaunch());for(const viewport of [{width:390,height:844},{width:768,height:1024},{width:1440,height:900}]){await page.setViewportSize(viewport);await page.evaluate(()=>showLessonPreview("a1-school-contact"));await expect(page.locator(".learning-preview")).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1)).toBe(false);await page.evaluate(()=>showLessonPreview("a1-mission-school-day"));await expect(page.locator(".learning-preview.mission-preview")).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1)).toBe(false);}await page.setViewportSize({width:390,height:844});await page.evaluate(()=>showLessonPreview("a1-short-messages"));await page.locator('.learning-preview [data-action="start"]').click();await expect(page.locator(".learning-teaching-card")).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1)).toBe(false);
});

test("A1 completion mission is separate and follows all ten unit capstones", async ({ page }) => {
  await openCleanApp(page);const audit=await page.evaluate(()=>{const course=window.NEDERURDU_COURSE,chapter=course.chapters.find((item)=>item.id==="a1"),mission=course.missions.find((item)=>item.id==="a1-chapter-completion-mission"),unitMissionIds=course.units.filter((unit)=>unit.chapterId==="a1").flatMap((unit)=>unit.capstoneMissionIds);return{last:chapter.lessons.at(-1)?.id,normal:chapter.lessonIds.length,missions:chapter.missionIds.length,completionId:chapter.contract.completionMissionId,completionCheck:mission.completionCheck,unitId:mission.unitId,unitMissionIds,prerequisites:mission.prerequisiteMissionIds,inUnit:course.units.some((unit)=>unit.missionIds.includes(mission.id))};});
  expect(audit.last).toBe("a1-chapter-completion-mission");expect(audit.normal).toBe(44);expect(audit.missions).toBe(11);expect(audit.completionId).toBe(audit.last);expect(audit.completionCheck).toBe(true);expect(audit.unitId).toBe("a1-chapter-completion");expect(audit.unitMissionIds).toHaveLength(10);expect(audit.prerequisites).toEqual(audit.unitMissionIds);expect(audit.inUnit).toBe(false);
});

test("A1 completion mission covers ten units and all five required skill areas", async ({ page }) => {
  await openCleanApp(page);const audit=await page.evaluate(()=>{const course=window.NEDERURDU_COURSE,mission=course.missions.find((item)=>item.id==="a1-chapter-completion-mission"),skillById=new Map(course.skills.map((skill)=>[skill.id,skill])),lessonById=new Map(course.lessons.map((lesson)=>[lesson.id,lesson])),unitIds=[...new Set(mission.assessmentSkillIds.map((id)=>lessonById.get(skillById.get(id)?.introducedInLessonId)?.unitId).filter(Boolean))];const areas={meaning:(q)=>["meaning","reverse","image-choice"].includes(q.type),listening:(q)=>q.type==="listen-choice",reading:(q)=>q.type==="document-choice",speaking:(q)=>q.type==="speak-repeat"&&q.scored===false,use:(q)=>q.phase==="use"&&["situation","build","sequence","short-input","fill-gap"].includes(q.type)};return{skills:mission.assessmentSkillIds.length,concepts:mission.conceptIds.length,unitIds,areas:mission.completionSkillAreas,variants:mission.variants.map((variant)=>{const use=variant.questions.filter((question)=>question.phase==="use"),check=variant.questions.filter((question)=>question.phase==="independent-check"),useSkills=new Set(use.flatMap(getQuestionSkillIds)),checkSkills=new Set(check.flatMap(getQuestionSkillIds));return{use:use.length,check:check.length,missingUse:mission.assessmentSkillIds.filter((id)=>!useSkills.has(id)),missingCheck:mission.assessmentSkillIds.filter((id)=>!checkSkills.has(id)),evidence:Object.values(areas).map((test)=>variant.questions.some(test))};})};});
  expect(audit.skills).toBe(10);expect(audit.concepts).toBe(10);expect(audit.unitIds).toHaveLength(10);expect(audit.areas).toEqual(["meaning","listening","reading","speaking-support","practical-use"]);for(const variant of audit.variants){expect(variant.use).toBe(6);expect(variant.check).toBe(6);expect(variant.missingUse).toEqual([]);expect(variant.missingCheck).toEqual([]);expect(variant.evidence).toEqual([true,true,true,true,true]);}
});

test("A1 completion mission uses only earlier authored skills with complete feedback", async ({ page }) => {
  await openCleanApp(page);const audit=await page.evaluate(()=>{const course=window.NEDERURDU_COURSE,chapter=course.chapters.find((item)=>item.id==="a1"),mission=course.missions.find((item)=>item.id==="a1-chapter-completion-mission"),lessonOrder=new Map(chapter.lessons.map((lesson,index)=>[lesson.id,index])),conceptById=new Map(course.concepts.map((concept)=>[concept.id,concept])),ids=mission.questions.map((question)=>question.id);return{newSkills:mission.introducesNewSkills,unseen:mission.conceptIds.filter((id)=>{const concept=conceptById.get(id);return !concept||!lessonOrder.has(concept.introducedInLessonId)||lessonOrder.get(concept.introducedInLessonId)>=lessonOrder.get(mission.id);}),duplicateIds:ids.length-new Set(ids).size,invalid:mission.questions.filter((question)=>!/^a1-authored:chapter-completion-mission:variant-[1-3]:(?:(?:use|independent-check):slot-[1-6]|role-play)$/.test(question.scenarioSource)||!question.instructionUrdu||(!isInfoQuestion(question)&&(!question.explainCorrectUrdu||!question.explainWrongUrdu))||(!isInfoQuestion(question)&&question.options?.length&&!question.options.includes(question.answer))).map((question)=>question.id)};});
  expect(audit.newSkills).toBe(false);expect(audit.unseen).toEqual([]);expect(audit.duplicateIds).toBe(0);expect(audit.invalid).toEqual([]);
});

test("A1 completion preview stays locked until every unit mission is practiced", async ({ page }) => {
  await openCleanApp(page,{selectedChapterId:"a1"});await page.evaluate(()=>{finishLaunch();const mission=window.NEDERURDU_COURSE.missions.find((item)=>item.id==="a1-chapter-completion-mission"),saved=JSON.parse(localStorage.getItem("nederurdu-progress-v4")||"{}"),skillMastery={...(saved.skillMastery||{})};for(const skillId of mission.prerequisites.skillIds)skillMastery[skillId]={status:"practiced",lessonId:mission.id};saveProgress({...saved,skillMastery});showLessonPreview(mission.id);});
  await expect(page.locator(".learning-preview.mission-preview")).toBeVisible();await expect(page.locator('.learning-preview [data-action="start"]')).toBeDisabled();await expect(page.locator(".prerequisite-guidance")).toContainText("پہلے یہ یونٹ مشن مکمل کریں");await expect(page.locator(".prerequisite-skill-list").first()).toContainText("میری معلومات");await page.evaluate(()=>{const mission=window.NEDERURDU_COURSE.missions.find((item)=>item.id==="a1-chapter-completion-mission"),saved=JSON.parse(localStorage.getItem("nederurdu-progress-v4")||"{}"),lessonMastery={...(saved.lessonMastery||{})};for(const id of mission.prerequisiteMissionIds)lessonMastery[id]={status:"practiced",lessonId:id};saveProgress({...saved,lessonMastery});showLessonPreview(mission.id);});await expect(page.locator('.learning-preview [data-action="start"]')).toBeEnabled();
});

test("A1 completion appears as the final stop on the journey map", async ({ page }) => {
  await openCleanApp(page, { selectedChapterId: "a1" });
  await page.evaluate(() => finishLaunch());
  await page.locator('.bottom-nav [data-action="journey"]').click();
  await expect(page.locator('.map[data-chapter="a1"]')).toBeVisible();
  const lastUnit = page.locator(".map-unit").last();
  await expect(lastUnit).toHaveClass(/map-unit-trophy/);
  const nodeIds = await page.locator(".map-node").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-lesson")));
  expect(nodeIds.at(-1)).toBe("a1-chapter-completion-mission");
});

test("A1 completion preview and first Use task fit all target widths", async ({ page }) => {
  await openCleanApp(page,{selectedChapterId:"a1"});await page.evaluate(()=>finishLaunch());await makeMissionReady(page,"a1-chapter-completion-mission");for(const viewport of [{width:390,height:844},{width:768,height:1024},{width:1440,height:900}]){await page.setViewportSize(viewport);await page.evaluate(()=>showLessonPreview("a1-chapter-completion-mission"));await expect(page.locator(".learning-preview.mission-preview")).toBeVisible();await expect(page.locator(".learning-preview-phases .learning-phase-chip")).toHaveCount(4);expect(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1)).toBe(false);}await page.setViewportSize({width:390,height:844});await page.locator('.learning-preview [data-action="start"]').click();await completeMissionRolePlay(page);await expect(page.locator(".mission-lesson.learning-phase-use")).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1)).toBe(false);
});

test("repeating a lesson selects incomplete runs before non-secure runs", async ({ page }) => {
  await openCleanApp(page);
  const selection = await page.evaluate(() => {
    const lesson = window.NEDERURDU_COURSE.lessons.find((item) => item.learning.runs.length >= 3);
    const runIds = lesson.learning.runs.map((run) => run.id);
    const chooseWith = (completedRunIds, secureRunIds) => {
      const saved = JSON.parse(localStorage.getItem("nederurdu-progress-v4") || "{}");
      saveProgress({
        ...saved,
        lessonRunProgress: {
          ...(saved.lessonRunProgress || {}),
          [lesson.id]: { completedRunIds, secureRunIds }
        }
      });
      return selectLearningRun(lesson).id;
    };
    return {
      runIds,
      initial: chooseWith([], []),
      afterFirstCompleted: chooseWith([runIds[0]], []),
      afterAllCompleted: chooseWith(runIds, [runIds[0]]),
      afterAllSecure: chooseWith(runIds, runIds)
    };
  });

  expect(selection.initial).toBe(selection.runIds[0]);
  expect(selection.afterFirstCompleted).toBe(selection.runIds[1]);
  expect(selection.afterAllCompleted).toBe(selection.runIds[1]);
  expect(selection.afterAllSecure).toBe(selection.runIds.at(-1));
});

test("A2 practical lessons use capped learning runs with complete phases", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const a2 = window.NEDERURDU_CHAPTERS.find((chapter) => chapter.id === "a2");
    const ids = [
      "a2-gemeente-documents", "a2-work-conditions", "a2-parent-school", "a2-landlord-repairs",
      "a2-doctor-advice", "a2-bills-banking", "a2-customer-complaints", "a2-formal-digital-messages"
    ];
    const pathIds = a2.subchapters.flatMap((subchapter) => subchapter.lessonIds);
    return {
      count: a2.lessons.length,
      duplicatedPathLessons: pathIds.filter((id, index) => pathIds.indexOf(id) !== index),
      lessons: ids.map((id) => {
        const lesson = a2.lessons.find((item) => item.id === id);
        const questions = lesson.exercises || lesson.questions || [];
        return {
          id,
          runs: lesson.learning.runs.map((run) => {
            const generated = buildLearningFirstSession(lesson, run);
            return {
              newConceptCount: run.newConceptIds.length,
              phases: [...new Set(generated.map(getQuestionPhase))],
              checkCount: generated.filter((question) => getQuestionPhase(question) === "check").length
            };
          }),
          missingVisualIds: questions.filter((question) => question.type === "image-choice" && !question.visualId).map((question) => question.id),
          unsafeImageChoices: questions
            .filter((question) => question.type === "image-choice" && (/[,?!]/.test(question.answer) || String(question.answer).trim().split(/\s+/).length > 3))
            .map((question) => question.id),
          missingAudio: questions.filter((question) => question.type === "listen-choice" && !question.speak).map((question) => question.id)
        };
      })
    };
  });

  expect(audit.duplicatedPathLessons).toEqual([]);
  for (const lesson of audit.lessons) {
    expect(lesson.missingVisualIds, lesson.id).toEqual([]);
    expect(lesson.unsafeImageChoices, lesson.id).toEqual([]);
    expect(lesson.missingAudio, lesson.id).toEqual([]);
    expect(lesson.runs.length, lesson.id).toBeGreaterThan(0);
    for (const run of lesson.runs) {
      expect(run.newConceptCount, lesson.id).toBeLessThanOrEqual(4);
      expect(run.phases, lesson.id).toEqual(["learn", "understand", "guided", "use", "check"]);
      expect(run.checkCount, lesson.id).toBeGreaterThanOrEqual(4);
      expect(run.checkCount, lesson.id).toBeLessThanOrEqual(6);
    }
  }
});

test("A1 and A2 selected reading tasks use authentic documents that grow in complexity", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const selectedQuestions = (lesson) => {
      const byId = new Map();
      for (const question of lesson.exercises || lesson.questions || []) {
        byId.set(question.id, question);
        if (question.legacyId) byId.set(question.legacyId, question);
      }
      const ids = lesson.learning.runs.flatMap((run) => {
        const phases = run.phases || {};
        return [
          ...(phases.understand?.exerciseIds || []),
          ...(phases.guidedPractice?.exerciseIds || phases.guided?.exerciseIds || []),
          ...(phases.use?.exerciseIds || []),
          ...(phases.independentCheck?.exerciseIds || phases.check?.exerciseIds || [])
        ];
      });
      return [...new Map(ids.map((id) => byId.get(id)).filter(Boolean).map((question) => [question.id, question])).values()];
    };
    const facts = (question) => {
      const document = question.document || {};
      const rows = document.rows || [];
      const lines = [
        ...(document.lines || []),
        ...(document.paragraphs || []),
        document.body,
        document.text
      ].filter(Boolean);
      const allText = [
        document.title,
        ...rows.flatMap((row) => [row.label, row.value]),
        ...lines
      ].filter(Boolean).join(" ");
      return {
        kind: document.documentKind || document.kind || question.documentKind || "",
        informationUnits: rows.length + lines.length,
        dutchWords: allText.match(/[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'-]*/g)?.length || 0,
        genericShell: rows.length === 1
          && document.title === "عملی معلومات"
          && rows[0]?.label === "اہم بات"
      };
    };
    return ["a1", "a2"].map((chapterId) => {
      const chapter = course.chapters.find((candidate) => candidate.id === chapterId);
      const unitResults = chapter.unitIds.map((unitId, unitIndex) => {
        const unit = course.units.find((candidate) => candidate.id === unitId);
        const lessons = unit.lessonIds.map((id) => course.lessons.find((candidate) => candidate.id === id)).filter(Boolean);
        const documents = lessons.flatMap((lesson) => (
          selectedQuestions(lesson)
            .filter((question) => question.type === "document-choice")
            .map((question) => ({ lessonId: lesson.id, question, facts: facts(question) }))
        ));
        const progress = chapter.unitIds.length > 1 ? unitIndex / (chapter.unitIds.length - 1) : 0;
        const minimumUnits = chapterId === "a2" ? (progress < 0.34 ? 2 : progress < 0.67 ? 3 : 4) : 2;
        const minimumWords = chapterId === "a2" ? (progress < 0.34 ? 6 : progress < 0.67 ? 10 : 14) : 4;
        return {
          unitId,
          documentCount: documents.length,
          invalid: documents.filter(({ facts: item }) => (
            !item.kind
            || /^(?:document|informatie|info|kaart|card)$/i.test(item.kind)
            || item.genericShell
            || item.informationUnits < minimumUnits
            || item.dutchWords < minimumWords
          )).map(({ question, facts: item }) => ({
            id: question.id,
            ...item,
            minimumUnits,
            minimumWords
          }))
        };
      });
      return { chapterId, unitResults };
    });
  });

  for (const chapter of audit) {
    for (const unit of chapter.unitResults) {
      expect(unit.documentCount, `${chapter.chapterId}/${unit.unitId}`).toBeGreaterThan(0);
      expect(unit.invalid, `${chapter.chapterId}/${unit.unitId}`).toEqual([]);
    }
  }
});

test("the current chapter completion mission samples every unit and materializes all five skill areas", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate((chapterIds) => {
    const course = window.NEDERURDU_COURSE;
    const areas = ["meaning", "listening", "reading", "speaking-support", "practical-use"];
    const hasEvidence = {
      meaning: (question) => ["meaning", "reverse", "image-choice"].includes(question.type),
      listening: (question) => question.type === "listen-choice",
      reading: (question) => question.type === "document-choice",
      "speaking-support": (question) => question.type === "speak-repeat" && question.scored === false,
      "practical-use": (question) => (
        question.phase === "use"
        && ["situation", "build", "sequence", "short-input", "fill-gap"].includes(question.type)
      )
    };
    return course.chapters.filter((chapter) => chapterIds.includes(chapter.id)).map((chapter) => {
      const mission = course.missions.find((candidate) => candidate.id === chapter.contract.completionMissionId);
      const representedUnitIds = new Set((mission?.assessmentSkillIds || []).map((skillId) => {
        const skill = course.skills.find((candidate) => candidate.id === skillId);
        return course.lessons.find((lesson) => lesson.id === skill?.introducedInLessonId)?.unitId;
      }).filter(Boolean));
      return {
        chapterId: chapter.id,
        completionMissionId: mission?.id || "",
        completionCheck: mission?.completionCheck,
        declaredAreas: mission?.completionSkillAreas || [],
        missingUnitIds: chapter.unitIds.filter((unitId) => !representedUnitIds.has(unitId)),
        variants: (mission?.variants || []).map((variant) => ({
          id: variant.id,
          missingAreas: areas.filter((area) => !variant.questions.some(hasEvidence[area]))
        }))
      };
    });
  }, CURRENT_CHAPTER_GATE_IDS);

  for (const chapter of audit) {
    expect(chapter.completionMissionId, chapter.chapterId).not.toBe("");
    expect(chapter.completionCheck, chapter.chapterId).toBe(true);
    expect(chapter.declaredAreas, chapter.chapterId).toEqual([
      "meaning", "listening", "reading", "speaking-support", "practical-use"
    ]);
    expect(chapter.missingUnitIds, chapter.chapterId).toEqual([]);
    expect(chapter.variants.length, chapter.chapterId).toBeGreaterThan(0);
    for (const variant of chapter.variants) {
      expect(variant.missingAreas, `${chapter.chapterId}/${variant.id}`).toEqual([]);
    }
  }
});

test("current-chapter daily-life missions use only declared prerequisite skills", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate((chapterIds) => {
    const cannedStage = /(?:آپ\s+اسی\s+جگہ\s+پہلی\s+بار\s+بات\s+شروع\s+کر\s+رہے\s+ہیں|اب\s+سامنے\s+والے\s+کی\s+اگلی\s+بات\s+کا\s+جواب\s+خود\s+دیں|اب\s+سامنے\s+والا\s+مزید\s+معلومات\s+مانگتا\s+ہے|آخر\s+میں\s+آپ\s+کو\s+بات\s+واضح\s+کرکے\s+کام\s+مکمل\s+کرنا\s+ہے)/u;
    const malformedPunctuation = /[؟?]{2,}|[۔.]{3,}|[،,]{2,}/u;
    const missions = window.NEDERURDU_CHAPTERS
      .filter((chapter) => chapterIds.includes(chapter.id))
      .flatMap((chapter) => chapter.lessons)
      .filter((lesson) => lesson.kind === "mission");
    return missions.map((mission) => ({
      id: mission.id,
      variants: mission.variants.length,
      lengths: mission.variants.map((variant) => variant.questions.length),
      duplicateIds: mission.questions.length - new Set(mission.questions.map((question) => question.id)).size,
      missingSkills: mission.questions.filter((question) => !getQuestionSkillIds(question).length).map((question) => question.id),
      undeclaredSkills: mission.questions
        .filter((question) => question.skillIds.some((skillId) => !mission.assessmentSkillIds.includes(skillId)))
        .map((question) => question.id),
      assessmentWithoutPrerequisite: mission.assessmentSkillIds
        .filter((skillId) => !mission.prerequisites.skillIds.includes(skillId)),
      invalidTyped: mission.questions.filter((question) => question.type === "short-input" && (!question.optional || !question.fallbackTiles?.length || !question.acceptedAnswers?.length)).map((question) => question.id),
      scoredSpeaking: mission.questions.filter((question) => question.type === "speak-repeat" && !isInfoQuestion(question)).map((question) => question.id),
      cannedStages: mission.questions.filter((question) => cannedStage.test(question.prompt || "")).map((question) => question.id),
      genericDocuments: mission.questions.filter((question) => (
        question.type === "document-choice"
        && question.document?.rows?.length === 2
        && question.document.rows[0]?.label === "موصولہ بات"
        && question.document.rows[1]?.label === "آپ کا کام"
      )).map((question) => question.id),
      malformedCopy: mission.questions.filter((question) => (
        malformedPunctuation.test(question.prompt || "")
        || malformedPunctuation.test(question.document?.title || "")
        || question.document?.rows?.some((row) => (
          malformedPunctuation.test(row.label || "") || malformedPunctuation.test(row.value || "")
        ))
      )).map((question) => question.id),
      variantsContract: mission.variants.map((variant) => {
        const checkQuestions = variant.questions.filter((question) => question.phase === "independent-check");
        const coveredSkills = new Set(variant.questions.flatMap(getQuestionSkillIds));
        return {
          checkCount: checkQuestions.length,
          missingSkills: mission.assessmentSkillIds.filter((skillId) => !coveredSkills.has(skillId))
        };
      })
    }));
  }, CURRENT_CHAPTER_GATE_IDS);

  expect(audit.length).toBeGreaterThan(0);
  for (const mission of audit) {
    expect(mission.variants, mission.id).toBeGreaterThan(0);
    expect(mission.lengths.every((length) => length > 0), mission.id).toBe(true);
    expect(mission.duplicateIds, mission.id).toBe(0);
    expect(mission.missingSkills, mission.id).toEqual([]);
    expect(mission.undeclaredSkills, mission.id).toEqual([]);
    expect(mission.assessmentWithoutPrerequisite, mission.id).toEqual([]);
    expect(mission.invalidTyped, mission.id).toEqual([]);
    expect(mission.scoredSpeaking, mission.id).toEqual([]);
    expect(mission.cannedStages, mission.id).toEqual([]);
    expect(mission.genericDocuments, mission.id).toEqual([]);
    expect(mission.malformedCopy, mission.id).toEqual([]);
    for (const variant of mission.variantsContract) {
      expect(variant.checkCount, mission.id).toBeGreaterThanOrEqual(4);
      expect(variant.checkCount, mission.id).toBeLessThanOrEqual(6);
      expect(variant.missingSkills, mission.id).toEqual([]);
    }
  }
});

test("A0 completion mission keeps its four phases and the corrected ticket-payment order", async ({ page }) => {
  await openCleanApp(page);
  const missionId = "a0-school-work-safety-mission";
  await makeMissionReady(page, missionId);
  await page.evaluate((id) => showLessonPreview(id), missionId);

  await expect(page.locator(".learning-preview.mission-preview")).toBeVisible();
  await expect(page.locator(".learning-preview-content")).not.toContainText("اس بار کیا نیا ہے؟");
  await expect(page.locator(".learning-preview-phases .learning-phase-chip")).toHaveCount(4);

  const sequenceAudit = await page.evaluate((id) => {
    const mission = window.NEDERURDU_COURSE.missions.find((candidate) => candidate.id === id);
    const sequences = mission.variants.flatMap((variant) => variant.questions).filter((question) => (
      question.type === "sequence"
      && String(question.answer || "").includes("ik wil een kaartje")
      && String(question.answer || "").includes("ik betaal met pin")
    ));
    return {
      count: sequences.length,
      ordered: sequences.every((question) => (
        question.answer === "ik wil een kaartje | ik betaal met pin"
        && question.tiles?.[0] === "ik wil een kaartje"
        && question.tiles?.[1] === "ik betaal met pin"
      ))
    };
  }, missionId);
  expect(sequenceAudit).toEqual({ count: 6, ordered: true });

  await page.locator('.learning-preview [data-action="start"]').click();
  await expect(page.locator(".quiz-screen.mission-lesson")).toBeVisible();
  await expect(page.locator(".learning-phase-track .learning-phase-step")).toHaveCount(4);
  await completeMissionRolePlay(page);
  expect(await page.evaluate(() => getQuestionPhase(getActiveQuestion()))).toBe("use");
});

test("mission preview and run show only the four declared mission phases", async ({ page }) => {
  await openCleanApp(page);
  const missionId = "a1-mission-phone-internet";
  await makeMissionReady(page, missionId);
  await page.evaluate((id) => showLessonPreview(id), missionId);

  await expect(page.locator(".learning-preview.mission-preview")).toBeVisible();
  await expect(page.locator(".learning-preview-content .eyeline").first()).toHaveText("اس مشن میں استعمال ہونے والی سیکھی ہوئی باتیں");
  await expect(page.locator(".learning-preview-content")).not.toContainText("اس بار کیا نیا ہے؟");
  await expect(page.locator(".learning-preview-phases .learning-phase-chip")).toHaveCount(4);
  expect(await page.evaluate((id) => (
    window.NEDERURDU_COURSE.missions.find((mission) => mission.id === id).learning.phaseOrder
  ), missionId)).toEqual(["preview", "use", "independent-check", "correction"]);

  await page.locator('.learning-preview [data-action="start"]').click();
  await expect(page.locator(".quiz-screen")).toBeVisible();
  await expect(page.locator(".learning-phase-track .learning-phase-step")).toHaveCount(4);
});

test("mission replay rotates variants and typed normalization is forgiving", async ({ page }) => {
  await openCleanApp(page);
  const result = await page.evaluate(() => {
    const mission = window.NEDERURDU_CHAPTERS.flatMap((chapter) => chapter.lessons).find((lesson) => lesson.id === "a1-mission-phone-internet");
    const first = buildSessionQuestions(mission).map((question) => question.id);
    const firstExpected = mission.variants[0].questions.map((question) => question.id);
    saveProgress({ ...JSON.parse(localStorage.getItem("nederurdu-progress-v4") || "{}"), missionVariantRuns: { [mission.id]: 1 } });
    const second = buildSessionQuestions(mission).map((question) => question.id);
    const secondExpected = mission.variants[1].questions.map((question) => question.id);
    return {
      firstVariant: first,
      firstExpected,
      secondVariant: second,
      secondExpected,
      normalized: normalizeTypedAnswer("  IK   BEL U LATER!  "),
      accepted: getAcceptedAnswers({ answer: "ik bel u later.", acceptedAnswers: ["ik bel u later"] })
    };
  });
  expect(result.firstVariant).toEqual(result.firstExpected);
  expect(result.secondVariant).toEqual(result.secondExpected);
  expect(result.normalized).toBe("ik bel u later");
  expect(result.accepted).toEqual(["ik bel u later", "ik bel u later"]);
});

test("mission starts in Use then renders a readable authored document", async ({ page }) => {
  await openCleanApp(page);
  await makeMissionReady(page, "a1-mission-phone-internet");
  await page.evaluate(() => startLesson("a1-mission-phone-internet"));
  await completeMissionRolePlay(page);
  await expect(page.locator(".quiz-screen.mission-lesson.learning-phase-use")).toBeVisible();
  expect(await page.evaluate(() => getQuestionPhase(getActiveQuestion()))).toBe("use");
  await page.evaluate(() => {
    const documentIndex = sessionQuestions.findIndex((question) => (
      question.type === "document-choice" && getQuestionPhase(question) === "use"
    ));
    if (documentIndex < 0) throw new Error("Mission is missing its authored Use document.");
    activeQuestionIndex = documentIndex;
    selectedAnswer = "";
    checked = false;
    render();
  });
  const document = page.locator(".practice-document");
  await expect(document).toBeVisible();
  await expect(document.locator(":scope > strong")).not.toHaveText("");
  expect(await document.locator("div").count()).toBeGreaterThanOrEqual(2);
  await expect(document).not.toContainText("موصولہ بات");
  await expect(document).not.toContainText("آپ کا کام");
  for (const value of await document.locator("div b").allTextContents()) {
    expect(value.trim()).not.toBe("");
  }
  await expect(page.locator('[data-action="check"]')).toBeDisabled();
});

test("mission build exercise renders a working word bank", async ({ page }) => {
  await openCleanApp(page);
  await makeMissionReady(page, "a1-mission-phone-internet");
  await page.evaluate(() => {
    startLesson("a1-mission-phone-internet");
    const buildIndex = sessionQuestions.findIndex((question) => (
      question.type === "build" && getQuestionPhase(question) === "check"
    ));
    if (buildIndex < 0) throw new Error("Mission is missing its Independent Check build exercise.");
    activeQuestionIndex = buildIndex;
    buildAnswerIds = [];
    selectedAnswer = "";
    checked = false;
    render();
  });
  await expect(page.locator(".build-bank")).toBeVisible();
  const result = await page.evaluate(() => {
    const question = getActiveQuestion();
    const used = new Set();
    for (const word of question.answer.split(" ")) {
      const tile = getAnswerTiles(question).find((item) => item.word === word && !used.has(item.id));
      used.add(tile.id);
      selectBuildTile(tile.id);
    }
    checkAnswer();
    return document.querySelector(".quiz-feedback-panel")?.className || "";
  });
  expect(result).toContain("correct");
});

test("speaking self-check is unscored and alternate skill review changes the prompt", async ({ page }) => {
  await openCleanApp(page);
  await makeMissionReady(page, "a1-chapter-completion-mission");
  const audit = await page.evaluate(() => {
    const mission = window.NEDERURDU_CHAPTERS.flatMap((chapter) => chapter.lessons)
      .find((lesson) => lesson.id === "a1-chapter-completion-mission");
    const speaking = mission.variants.flatMap((variant) => variant.questions)
      .find((question) => question.type === "speak-repeat");
    if (!speaking) throw new Error("A1 completion mission is missing its speaking self-check.");
    const speakingSkillIds = getQuestionSkillIds(speaking);
    saveProgress({
      ...JSON.parse(localStorage.getItem("nederurdu-progress-v4") || "{}"),
      mistakes: [{
        lessonId: mission.id,
        questionId: speaking.id,
        skillIds: speakingSkillIds,
        prompt: speaking.prompt,
        answer: speaking.answer
      }]
    });
    const replacement = getMistakeReviewQuestions()[0];
    if (!replacement) throw new Error("Speaking self-check did not produce a same-skill review alternative.");
    return {
      speakingIsInfo: isInfoQuestion(speaking),
      speakingScored: speaking.scored,
      replacementId: replacement.id,
      sourceId: speaking.id,
      sameSkill: getQuestionSkillIds(replacement).some((skillId) => speakingSkillIds.includes(skillId))
    };
  });
  expect(audit.speakingIsInfo).toBe(true);
  expect(audit.speakingScored).toBe(false);
  expect(audit.replacementId).not.toBe(audit.sourceId);
  expect(audit.sameSkill).toBe(true);
});

test("A2 Unit 1 has three practical lessons with capped complete learning runs", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a2-gemeente-forms");
    const lessons = (unit?.lessonIds || [])
      .map((lessonId) => course.lessons.find((candidate) => candidate.id === lessonId))
      .filter(Boolean);
    return {
      outcomeUrdu: unit?.outcomeUrdu || "",
      lessonIds: lessons.map((lesson) => lesson.id),
      lessons: lessons.map((lesson) => ({
        id: lesson.id,
        outcomeUrdu: lesson.outcomeUrdu,
        runs: lesson.learning.runs.map((run) => ({
          newConceptCount: run.newConceptIds.length,
          phases: Object.keys(run.phases || {}),
          checkCount: run.phases?.independentCheck?.exerciseIds?.length || 0
        }))
      }))
    };
  });

  expect(audit.outcomeUrdu).toMatch(/[\u0600-\u06ff]/u);
  expect(audit.lessonIds).toEqual([
    "a2-separable-verbs-routine",
    "a2-gemeente-official",
    "a2-gemeente-documents"
  ]);
  for (const lesson of audit.lessons) {
    expect(lesson.outcomeUrdu, lesson.id).toMatch(/[\u0600-\u06ff]/u);
    expect(lesson.runs.length, lesson.id).toBeGreaterThan(0);
    for (const run of lesson.runs) {
      expect(run.newConceptCount, lesson.id).toBeLessThanOrEqual(4);
      expect(run.phases, lesson.id).toEqual([
        "preview", "learn", "understand", "guidedPractice", "use", "independentCheck", "correction"
      ]);
      expect(run.checkCount, lesson.id).toBeGreaterThanOrEqual(4);
      expect(run.checkCount, lesson.id).toBeLessThanOrEqual(6);
    }
  }
});

test("A2 Unit 1 gives every new target an authored Urdu teaching record", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const conceptById = new Map(course.concepts.map((concept) => [concept.id, concept]));
    const unit = course.units.find((candidate) => candidate.id === "a2-gemeente-forms");
    return (unit?.lessonIds || []).flatMap((lessonId) => {
      const lesson = course.lessons.find((candidate) => candidate.id === lessonId);
      return (lesson?.newConceptIds || []).map((conceptId) => {
        const concept = conceptById.get(conceptId);
        return {
          lessonId,
          dutch: concept?.dutch || "",
          complete: [
            concept?.urdu,
            concept?.pronunciationUrdu,
            concept?.usageUrdu,
            concept?.usageBoundaryUrdu,
            concept?.commonConfusionUrdu,
            concept?.exampleDutch,
            concept?.exampleUrdu
          ].every(Boolean),
          authored: /^a2-authored:/.test(String(concept?.guidanceSource || "")),
          examples: concept?.examples?.length || 0
        };
      });
    });
  });

  expect(audit.length).toBe(31);
  for (const concept of audit) {
    expect(concept.complete, `${concept.lessonId}: ${concept.dutch}`).toBe(true);
    expect(concept.authored, `${concept.lessonId}: ${concept.dutch}`).toBe(true);
    expect(concept.examples, `${concept.lessonId}: ${concept.dutch}`).toBeGreaterThan(0);
  }
});

test("A2 Unit 1 teaches typed documents and uses only authored practical situations", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a2-gemeente-forms");
    const lessons = (unit?.lessonIds || [])
      .map((lessonId) => course.lessons.find((candidate) => candidate.id === lessonId))
      .filter(Boolean);
    const documents = [];
    const invalidUse = [];
    for (const lesson of lessons) {
      const byId = new Map(lesson.exercises.map((question) => [question.id, question]));
      for (const run of lesson.learning.runs) {
        for (const id of run.phases.understand.exerciseIds) {
          const question = byId.get(id);
          if (question?.type !== "document-choice") continue;
          const text = [
            question.document?.title,
            ...(question.document?.rows || []).flatMap((row) => [row.label, row.value])
          ].filter(Boolean).join(" ");
          documents.push({
            id,
            kind: question.document?.documentKind || "",
            rows: question.document?.rows?.length || 0,
            dutchWords: text.match(/[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'-]*/g)?.length || 0,
            source: question.scenarioSource || ""
          });
        }
        for (const id of run.phases.use.exerciseIds) {
          const question = byId.get(id);
          if (question?.scored === false || isInfoQuestion(question)) continue;
          if (!/^a2-authored:/.test(String(question?.scenarioSource || ""))) {
            invalidUse.push({ id, source: question?.scenarioSource || "" });
          }
        }
      }
    }
    return { documents, invalidUse };
  });

  expect(audit.documents.length).toBe(8);
  for (const document of audit.documents) {
    expect(document.kind, document.id).not.toBe("");
    expect(document.rows, document.id).toBeGreaterThanOrEqual(3);
    expect(document.dutchWords, document.id).toBeGreaterThanOrEqual(6);
    expect(document.source, document.id).toMatch(/^a2-authored:/);
  }
  expect(audit.invalidUse).toEqual([]);
});

test("A2 Unit 1 uses genuine prerequisites and its mission covers every selected skill", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unit = course.units.find((candidate) => candidate.id === "a2-gemeente-forms");
    const lessons = (unit?.lessonIds || [])
      .map((lessonId) => course.lessons.find((candidate) => candidate.id === lessonId))
      .filter(Boolean);
    const mission = (unit?.missionIds || [])
      .map((missionId) => course.missions.find((candidate) => candidate.id === missionId))
      .find(Boolean);
    const skillById = new Map(course.skills.map((skill) => [skill.id, skill]));
    const representedLessons = new Set((mission?.assessmentSkillIds || []).map((skillId) => (
      skillById.get(skillId)?.introducedInLessonId
    )).filter(Boolean));
    return {
      lessonIds: lessons.map((lesson) => lesson.id),
      invalidPrerequisites: lessons.flatMap((lesson) => (
        (lesson.prerequisites?.lessonIds || []).filter((id) => (
          !id.startsWith("a1-")
          && !lessons.slice(0, lessons.indexOf(lesson)).some((candidate) => candidate.id === id)
        )).map((id) => ({ lessonId: lesson.id, prerequisiteId: id }))
      )),
      missionId: mission?.id || "",
      missingPrerequisiteLessons: lessons.map((lesson) => lesson.id)
        .filter((id) => !(mission?.prerequisites?.lessonIds || []).includes(id)),
      missingRepresentedLessons: lessons.map((lesson) => lesson.id)
        .filter((id) => !representedLessons.has(id)),
      variants: (mission?.variants || []).map((variant) => {
        const useQuestions = variant.questions.filter((question) => question.phase === "use");
        const checkQuestions = variant.questions.filter((question) => question.phase === "independent-check");
        const useSkills = new Set(useQuestions.flatMap(getQuestionSkillIds));
        const checkSkills = new Set(checkQuestions.flatMap(getQuestionSkillIds));
        return {
          id: variant.id,
          useCount: useQuestions.length,
          checkCount: checkQuestions.length,
          missingUse: (mission?.assessmentSkillIds || []).filter((id) => !useSkills.has(id)),
          missingCheck: (mission?.assessmentSkillIds || []).filter((id) => !checkSkills.has(id)),
          sources: variant.questions.map((question) => question.scenarioSource || "")
        };
      })
    };
  });

  expect(audit.lessonIds).toEqual([
    "a2-separable-verbs-routine", "a2-gemeente-official", "a2-gemeente-documents"
  ]);
  expect(audit.invalidPrerequisites).toEqual([]);
  expect(audit.missionId).toBe("a2-mission-social-help");
  expect(audit.missingPrerequisiteLessons).toEqual([]);
  expect(audit.missingRepresentedLessons).toEqual([]);
  expect(audit.variants.length).toBe(3);
  for (const variant of audit.variants) {
    expect(variant.useCount, variant.id).toBe(6);
    expect(variant.checkCount, variant.id).toBe(6);
    expect(variant.missingUse, variant.id).toEqual([]);
    expect(variant.missingCheck, variant.id).toEqual([]);
    expect(variant.sources.every((source) => /^a2-authored:/.test(source)), variant.id).toBe(true);
  }
});

test("A2 Unit 1 preview teaching and mission stay inside phone tablet and desktop widths", async ({ page }) => {
  await openCleanApp(page, { selectedChapterId: "a2" });
  await page.evaluate(() => finishLaunch());

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 }
  ]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => showLessonPreview("a2-gemeente-documents"));
    await expect(page.locator(".learning-preview")).toBeVisible();
    const lessonOverflow = await page.evaluate(() => (
      document.documentElement.scrollWidth > window.innerWidth + 1
    ));
    expect(lessonOverflow, `${viewport.width}px lesson preview`).toBe(false);

    await page.evaluate(() => showLessonPreview("a2-mission-social-help"));
    await expect(page.locator(".learning-preview.mission-preview")).toBeVisible();
    const missionOverflow = await page.evaluate(() => (
      document.documentElement.scrollWidth > window.innerWidth + 1
    ));
    expect(missionOverflow, `${viewport.width}px mission preview`).toBe(false);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => showLessonPreview("a2-separable-verbs-routine"));
  await page.locator('.learning-preview [data-action="start"]').click();
  await expect(page.locator(".learning-teaching-card")).toBeVisible();
  const teachingOverflow = await page.evaluate(() => (
    document.documentElement.scrollWidth > window.innerWidth + 1
  ));
  expect(teachingOverflow).toBe(false);
});

test("A2 full chapter has eight authored practical units and one separate completion mission", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const units = course.units.filter((unit) => unit.chapterId === "a2");
    const lessons = course.lessons.filter((lesson) => lesson.chapterId === "a2");
    const missions = course.missions.filter((mission) => mission.chapterId === "a2");
    return {
      unitIds: units.map((unit) => unit.id),
      lessonCount: lessons.length,
      unitMissionIds: units.flatMap((unit) => unit.missionIds),
      completionMissionId: course.chapters.find((chapter) => chapter.id === "a2")?.contract?.completionMissionId,
      missionIds: missions.map((mission) => mission.id),
      invalidRuns: lessons.flatMap((lesson) => lesson.learning.runs
        .filter((run) => (
          run.newConceptIds.length > 4
          || run.phases.independentCheck.exerciseIds.length < 4
          || run.phases.independentCheck.exerciseIds.length > 6
        ))
        .map((run) => ({ lessonId: lesson.id, runId: run.id }))),
      invalidConcepts: lessons.flatMap((lesson) => lesson.newConceptIds
        .map((conceptId) => course.concepts.find((concept) => concept.id === conceptId))
        .filter((concept) => !concept || ![
          concept.urdu,
          concept.pronunciationUrdu,
          concept.usageUrdu,
          concept.usageBoundaryUrdu,
          concept.commonConfusionUrdu,
          concept.exampleDutch,
          concept.exampleUrdu
        ].every(Boolean) || !/^a2-authored:/.test(String(concept.guidanceSource || "")))
        .map((concept) => ({ lessonId: lesson.id, conceptId: concept?.id || "missing" })))
    };
  });

  expect(audit.unitIds).toEqual([
    "a2-gemeente-forms",
    "a2-work-school",
    "a2-school-contact",
    "a2-health-doctor",
    "a2-housing-problems",
    "a2-shopping-complaints",
    "a2-bills-banking",
    "a2-messages-emails"
  ]);
  expect(audit.lessonCount).toBe(20);
  expect(audit.unitMissionIds).toHaveLength(8);
  expect(new Set(audit.unitMissionIds).size).toBe(8);
  expect(audit.completionMissionId).toBe("a2-chapter-completion-mission");
  expect(audit.missionIds).toContain("a2-chapter-completion-mission");
  expect(audit.unitMissionIds).not.toContain("a2-chapter-completion-mission");
  expect(audit.invalidRuns).toEqual([]);
  expect(audit.invalidConcepts).toEqual([]);
});

test("A2 full chapter uses authored situations and typed documents in every lesson", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const lessons = course.lessons.filter((lesson) => lesson.chapterId === "a2");
    const invalidUse = [];
    const invalidDocuments = [];
    const lessonsWithoutDocuments = [];
    for (const lesson of lessons) {
      const byId = new Map(lesson.exercises.map((question) => [question.id, question]));
      let documentCount = 0;
      for (const run of lesson.learning.runs) {
        for (const id of run.phases.use.exerciseIds) {
          const question = byId.get(id);
          if (question?.scored === false || isInfoQuestion(question)) continue;
          if (!/^a2-authored:/.test(String(question.scenarioSource || ""))) {
            invalidUse.push({ lessonId: lesson.id, id, source: question?.scenarioSource || "" });
          }
        }
        for (const phase of ["understand", "use", "independentCheck"]) {
          for (const id of run.phases[phase].exerciseIds) {
            const question = byId.get(id);
            if (question?.type !== "document-choice") continue;
            documentCount += 1;
            const rows = question.document?.rows || [];
            const text = [
              question.document?.title,
              ...rows.flatMap((row) => [row.label, row.value])
            ].filter(Boolean).join(" ");
            const dutchWords = text.match(/[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'-]*/g)?.length || 0;
            if (
              !question.document?.documentKind
              || rows.length < 2
              || dutchWords < 6
              || !/^a2-authored:/.test(String(question.scenarioSource || ""))
            ) {
              invalidDocuments.push({ lessonId: lesson.id, id, rows: rows.length, dutchWords });
            }
          }
        }
      }
      if (!documentCount) lessonsWithoutDocuments.push(lesson.id);
    }
    return { invalidUse, invalidDocuments, lessonsWithoutDocuments };
  });

  expect(audit.invalidUse).toEqual([]);
  expect(audit.invalidDocuments).toEqual([]);
  expect(audit.lessonsWithoutDocuments).toEqual([]);
});

test("A2 full chapter missions cover their lessons and final mission covers all five areas", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const skillById = new Map(course.skills.map((skill) => [skill.id, skill]));
    const units = course.units.filter((unit) => unit.chapterId === "a2");
    const missionById = new Map(course.missions.map((mission) => [mission.id, mission]));
    const invalidUnitMissions = [];
    for (const unit of units) {
      const mission = missionById.get(unit.missionIds[0]);
      const representedLessons = new Set((mission?.assessmentSkillIds || [])
        .map((skillId) => skillById.get(skillId)?.introducedInLessonId)
        .filter(Boolean));
      if (!mission || unit.lessonIds.some((lessonId) => !representedLessons.has(lessonId))) {
        invalidUnitMissions.push(unit.id);
      }
      for (const variant of mission?.variants || []) {
        const useSkills = new Set(variant.questions
          .filter((question) => question.phase === "use")
          .flatMap(getQuestionSkillIds));
        const checkSkills = new Set(variant.questions
          .filter((question) => question.phase === "independent-check")
          .flatMap(getQuestionSkillIds));
        if ((mission.assessmentSkillIds || []).some((id) => !useSkills.has(id) || !checkSkills.has(id))) {
          invalidUnitMissions.push(`${unit.id}:${variant.id}`);
        }
      }
    }
    const completion = missionById.get("a2-chapter-completion-mission");
    const requiredMissionIds = units.flatMap((unit) => unit.missionIds);
    const representedUnitIds = new Set((completion?.assessmentSkillIds || [])
      .map((skillId) => skillById.get(skillId)?.introducedInLessonId)
      .map((lessonId) => course.lessons.find((lesson) => lesson.id === lessonId)?.unitId)
      .filter(Boolean));
    return {
      invalidUnitMissions,
      prerequisiteMissionIds: completion?.prerequisiteMissionIds || [],
      requiredMissionIds,
      representedUnitIds: [...representedUnitIds],
      completionVariants: (completion?.variants || []).map((variant) => ({
        checkCount: variant.questions.filter((question) => question.phase === "independent-check").length,
        meaning: variant.questions.some((question) => ["meaning", "reverse", "image-choice"].includes(question.type)),
        listening: variant.questions.some((question) => question.type === "listen-choice"),
        reading: variant.questions.some((question) => question.type === "document-choice"),
        speaking: variant.questions.some((question) => question.type === "speak-repeat" && question.scored === false),
        practical: variant.questions.some((question) => question.phase === "use" && ["situation", "build", "short-input"].includes(question.type))
      }))
    };
  });

  expect(audit.invalidUnitMissions).toEqual([]);
  expect(audit.prerequisiteMissionIds).toEqual(audit.requiredMissionIds);
  expect(new Set(audit.representedUnitIds)).toEqual(new Set([
    "a2-gemeente-forms", "a2-work-school", "a2-school-contact", "a2-health-doctor",
    "a2-housing-problems", "a2-shopping-complaints", "a2-bills-banking", "a2-messages-emails"
  ]));
  expect(audit.completionVariants).toHaveLength(3);
  for (const variant of audit.completionVariants) {
    expect(variant.checkCount).toBeGreaterThanOrEqual(4);
    expect(variant.checkCount).toBeLessThanOrEqual(6);
    expect(variant.meaning).toBe(true);
    expect(variant.listening).toBe(true);
    expect(variant.reading).toBe(true);
    expect(variant.speaking).toBe(true);
    expect(variant.practical).toBe(true);
  }
});

test("A2 full chapter representative previews remain responsive", async ({ page }) => {
  await openCleanApp(page, { selectedChapterId: "a2" });
  await page.evaluate(() => finishLaunch());
  const ids = [
    "a2-work-school",
    "a2-school-absence-notice",
    "a2-doctor-advice",
    "a2-landlord-repairs",
    "a2-customer-complaints",
    "a2-bills-banking",
    "a2-formal-digital-messages",
    "a2-chapter-completion-mission"
  ];
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 }
  ]) {
    await page.setViewportSize(viewport);
    for (const id of ids) {
      await page.evaluate((lessonId) => showLessonPreview(lessonId), id);
      await expect(page.locator(".learning-preview")).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      expect(overflow, `${id} at ${viewport.width}px`).toBe(false);
    }
  }
});

test("mission opens with a guided role-play that explains a wrong reply and unlocks when complete", async ({ page }) => {
  await openCleanApp(page);
  const missionId = "a1-mission-doctor";
  const script = await page.evaluate((id) => {
    const mission = window.NEDERURDU_COURSE.missions.find((item) => item.id === id);
    const question = mission.variants[0].questions[0];
    return {
      type: question.type,
      scored: question.scored,
      allMissions: window.NEDERURDU_COURSE.missions
        .filter((item) => item.id !== "a0-letters-sounds-mission")
        .every((item) => item.variants.every((variant) => variant.questions[0].type === "role-play")),
      replies: question.turns.filter((turn) => turn.speaker === "you")
        .map((turn) => ({ answer: turn.answer, wrong: turn.options.find((option) => option !== turn.answer) }))
    };
  }, missionId);
  expect(script.type).toBe("role-play");
  expect(script.scored).toBe(false);
  expect(script.allMissions).toBe(true);
  expect(script.replies.length).toBeGreaterThanOrEqual(2);

  await makeMissionReady(page, missionId);
  await page.evaluate((id) => startLesson(id), missionId);
  await expect(page.locator(".role-play-question")).toBeVisible();
  const next = page.locator('.quiz-action-bar [data-action="continue-info"]');
  await expect(next).toBeDisabled();

  await page.locator(`[data-action="role-play-choose"][data-answer="${script.replies[0].wrong}"]`).click();
  await expect(page.locator(".role-play-wrong")).toContainText(/[؀-ۿ]/);
  for (const reply of script.replies) {
    await page.locator(`[data-action="role-play-choose"][data-answer="${reply.answer}"]`).click();
  }
  await expect(page.locator(".role-play-done")).toBeVisible();
  await expect(page.locator(".role-play-turn.you")).toHaveCount(script.replies.length);
  await expect(next).toBeEnabled();
  await next.click();
  await expect(page.locator(".role-play-question")).toHaveCount(0);
});

test("A0 grammar lessons sit after the lessons that teach their words", async ({ page }) => {
  await openCleanApp(page);
  const audit = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    const unitIds = (unitId) => course.units.find((unit) => unit.id === unitId)?.lessonIds || [];
    const lesson = (id) => course.lessons.find((item) => item.id === id);
    return {
      firstSentences: unitIds("a0-first-sentences"),
      placeMovement: unitIds("a0-place-movement"),
      a1: Object.fromEntries([
        "a1-food-shopping", "a1-questions-help", "a1-plans-appointments", "a1-body-health", "a1-work-school-messages"
      ].map((id) => [id, unitIds(id)])),
      a0Ids: course.chapters.find((chapter) => chapter.id === "a0").lessonIds,
      runs: ["a0-verb-endings", "a1-past-was-had", "a1-object-pronouns", "a1-comparatives"]
        .map((id) => lesson(id)?.learning?.runs?.length || 0)
    };
  });
  const after = (ids, before, later) => {
    expect(ids.indexOf(before), before).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf(later), later).toBeGreaterThan(ids.indexOf(before));
  };
  after(audit.firstSentences, "a0-geen", "a0-verb-endings");
  expect(audit.placeMovement.indexOf("a0-plurals-er-is")).toBe(audit.placeMovement.indexOf("a0-home-needs") + 1);
  const moved = [
    ["a1-food-shopping", ["a1-cafe-food-needs"], "a1-adjective-endings"],
    ["a1-food-shopping", ["a1-adjective-endings", "a1-shopping-clothes"], "a1-comparatives"],
    ["a1-questions-help", ["a1-questions"], "a1-object-pronouns"],
    ["a1-questions-help", ["a1-object-pronouns"], "a1-modal-verbs"],
    ["a1-body-health", ["a1-health-appointments"], "a1-feelings-reflexive"],
    ["a1-work-school-messages", ["a1-past-was-had"], "a1-perfect-intro"]
  ];
  for (const [unitId, befores, lessonId] of moved) {
    for (const before of befores) after(audit.a1[unitId], before, lessonId);
  }
  expect(audit.a1["a1-food-shopping"].indexOf("a1-comparatives")).toBeLessThan(audit.a1["a1-food-shopping"].indexOf("a1-shopping-returns"));
  expect(audit.a1["a1-plans-appointments"].indexOf("a1-future-gaan")).toBe(0);
  expect(audit.a1["a1-plans-appointments"].indexOf("a1-future-gaan")).toBeLessThan(audit.a1["a1-plans-appointments"].indexOf("a1-plans-invitations"));
  expect(audit.a1["a1-questions-help"].indexOf("a1-object-pronouns")).toBe(audit.a1["a1-questions-help"].indexOf("a1-questions") + 1);
  expect(audit.a1["a1-questions-help"].indexOf("a1-modal-verbs")).toBeLessThan(audit.a1["a1-questions-help"].indexOf("a1-phone-calls"));
  expect(audit.a1["a1-questions-help"]).not.toContain("a1-polite-chunks");
  expect(audit.a1["a1-work-school-messages"].indexOf("a1-past-was-had")).toBe(0);
  expect(audit.a1["a1-body-health"].indexOf("a1-feelings-reflexive")).toBeLessThan(audit.a1["a1-body-health"].indexOf("a1-doctor-symptoms"));
  expect(audit.a1["a1-work-school-messages"].indexOf("a1-past-was-had")).toBeLessThan(audit.a1["a1-work-school-messages"].indexOf("a1-work-school-messages"));
  for (const oldId of ["a0-adjective-endings", "a0-comparatives", "a0-past-was-had", "a0-feelings-reflexive", "a0-object-pronouns", "a0-future-gaan"]) {
    expect(audit.a0Ids).not.toContain(oldId);
  }
  for (const runs of audit.runs) expect(runs).toBeGreaterThan(0);
});

test("saved progress on the old A0 grammar ids and the merged polite lesson carries over to the A1 lessons", async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("seeded-renamed-progress")) return;
    sessionStorage.setItem("seeded-renamed-progress", "1");
    localStorage.setItem("nederurdu-progress-v4", JSON.stringify({
      schemaVersion: 4,
      completedLessons: ["a0-greetings-courtesy", "a0-comparatives", "a0-past-was-had", "a1-polite-chunks"],
      scores: { "a0-comparatives": 12, "a1-polite-chunks": 9 },
      lessonMastery: {
        "a0-comparatives": { status: "practiced" },
        "a0-past-was-had": { status: "secure" },
        "a1-polite-chunks": { status: "practiced" }
      },
      lessonRunProgress: {
        "a0-comparatives": {
          completedRunIds: ["a0-comparatives:run:duurder--goedkoper--beter--kouder"],
          lastRunId: "a0-comparatives:run:duurder--goedkoper--beter--kouder"
        }
      },
      seenQuestionIds: ["a0-comparatives:exercise:old"],
      mistakes: [{ lessonId: "a0-future-gaan", prompt: "x", answer: "y" }],
      lastLessonId: "a0-object-pronouns",
      selectedChapterId: "a0"
    }));
  });
  await page.goto("/");
  const readSaved = () => page.evaluate(() => ({
    saved: JSON.parse(localStorage.getItem("nederurdu-progress-v4")),
    comparativesStatus: getLessonStatus("a1-comparatives"),
    pastStatus: getLessonStatus("a1-past-was-had"),
    objectPronounsStatus: getLessonStatus("a1-object-pronouns")
  }));
  const first = await readSaved();
  expect(first.saved.completedLessons).toEqual(expect.arrayContaining(["a0-greetings-courtesy", "a1-comparatives", "a1-past-was-had"]));
  expect(first.saved.completedLessons.some((id) => /^a0-(comparatives|past-was-had)$/.test(id))).toBe(false);
  expect(first.saved.scores).toEqual({ "a1-comparatives": 12, "a1-object-pronouns": 9 });
  expect(first.saved.completedLessons).toContain("a1-object-pronouns");
  expect(first.saved.completedLessons).not.toContain("a1-polite-chunks");
  expect(first.saved.lessonMastery["a1-polite-chunks"]).toBeUndefined();
  expect(first.objectPronounsStatus).toBe("practiced");
  expect(first.saved.lessonMastery["a0-comparatives"]).toBeUndefined();
  expect(first.comparativesStatus).toBe("practiced");
  expect(first.pastStatus).toBe("secure");
  expect(first.saved.lessonRunProgress["a0-comparatives"]).toBeUndefined();
  expect(first.saved.lessonRunProgress["a1-comparatives"].completedRunIds).toEqual([]);
  expect(first.saved.seenQuestionIds).toEqual(["a1-comparatives:exercise:old"]);
  expect(first.saved.mistakes[0].lessonId).toBe("a1-future-gaan");
  expect(first.saved.lastLessonId).toBe("a1-object-pronouns");

  await page.reload();
  const second = await readSaved();
  expect(second.saved.completedLessons).toEqual(first.saved.completedLessons);
  expect(second.saved.scores).toEqual(first.saved.scores);
  expect(second.saved.lessonRunProgress).toEqual(first.saved.lessonRunProgress);

  await page.evaluate(() => { selectedChapterId = "a1"; showLessonPreview("a1-comparatives"); });
  await expect(page.locator(".learning-preview")).toBeVisible();
});

test("lesson-id migration maps the merged greetings lesson to a1-details-forms", async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("seeded-greetings-merge")) return;
    sessionStorage.setItem("seeded-greetings-merge", "1");
    localStorage.setItem("nederurdu-progress-v4", JSON.stringify({
      schemaVersion: 4,
      completedLessons: ["a0-greetings-courtesy", "a1-greetings-personal-info"],
      scores: { "a1-greetings-personal-info": 8 },
      lessonMastery: { "a1-greetings-personal-info": { status: "practiced" } },
      mistakes: [{ lessonId: "a1-greetings-personal-info", prompt: "x", answer: "y" }],
      lastLessonId: "a1-greetings-personal-info",
      selectedChapterId: "a1"
    }));
  });
  await page.goto("/");
  const readSaved = () => page.evaluate(() => ({
    saved: JSON.parse(localStorage.getItem("nederurdu-progress-v4")),
    pathIds: window.NEDERURDU_COURSE.units.flatMap((unit) => unit.lessonIds),
    detailsStatus: getLessonStatus("a1-details-forms")
  }));
  const first = await readSaved();
  expect(first.pathIds).not.toContain("a1-greetings-personal-info");
  expect(first.saved.completedLessons).toEqual(expect.arrayContaining(["a0-greetings-courtesy", "a1-details-forms"]));
  expect(first.saved.completedLessons).not.toContain("a1-greetings-personal-info");
  expect(first.saved.scores).toEqual({ "a1-details-forms": 8 });
  expect(first.saved.lessonMastery["a1-greetings-personal-info"]).toBeUndefined();
  expect(first.detailsStatus).toBe("practiced");
  expect(first.saved.mistakes[0].lessonId).toBe("a1-details-forms");
  expect(first.saved.lastLessonId).toBe("a1-details-forms");

  await page.reload();
  const second = await readSaved();
  expect(second.saved.completedLessons).toEqual(first.saved.completedLessons);
  expect(second.saved.scores).toEqual(first.saved.scores);
});

test("lesson preview shows the unit's how-it-works-here card", async ({ page }) => {
  await openCleanApp(page);
  const cards = await page.evaluate(() => window.NEDERURDU_COURSE.units.map((unit) => [unit.id, unit.societyUrdu?.points?.length || 0]));
  expect(cards.length).toBeGreaterThan(20);
  for (const [, points] of cards) expect(points).toBe(3);

  await page.evaluate(() => showLessonPreview("a0-transport-directions"));
  const card = page.locator(".learning-preview .society-card");
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute("open", "");
  await expect(card).toContainText("یہاں ایسے ہوتا ہے");
  await expect(card).toContainText("112");

  await page.evaluate(() => showLessonPreview("a0-body-health"));
  await expect(page.locator(".learning-preview .society-card")).toBeVisible();
  await expect(page.locator(".learning-preview .society-card")).not.toHaveAttribute("open", "");
  await page.locator(".learning-preview .society-card summary").click();
  await expect(page.locator(".learning-preview .society-card li").first()).toBeVisible();
});

test("reading texts: four real-life texts close a Use phase with 3-4 questions", async ({ page }) => {
  await openCleanApp(page);
  const texts = await page.evaluate(() => {
    const course = window.NEDERURDU_COURSE;
    return course.lessons.flatMap((lesson) => {
      const reading = (lesson.exercises || []).filter((question) => question.readingText);
      if (!reading.length) return [];
      const run = lesson.learning.runs.find((item) => item.id === reading[0].runId);
      const session = buildLearningFirstSession(lesson, run);
      const positions = reading.map((question) => session.findIndex((item) => item.id === question.id));
      return [{
        lessonId: lesson.id,
        kind: reading[0].document.documentKind,
        count: reading.length,
        phases: [...new Set(positions.map((index) => getQuestionPhase(session[index])))],
        consecutive: positions.every((index, step) => index >= 0 && index === positions[0] + step),
        beforeCheck: getQuestionPhase(session[positions[positions.length - 1] + 1]) === "check",
        answersOffered: reading.every((question) => question.options.length === 3 && question.options.includes(question.answer))
      }];
    });
  });
  expect(texts.map((text) => [text.lessonId, text.kind])).toEqual([
    ["a1-pharmacy-medicine", "pharmacy-label"],
    ["a2-gemeente-official", "gemeente-letter"],
    ["a2-school-absence-notice", "school-app-message"],
    ["a2-landlord-repairs", "landlord-email"]
  ]);
  for (const text of texts) {
    expect(text.count, text.lessonId).toBeGreaterThanOrEqual(3);
    expect(text.count, text.lessonId).toBeLessThanOrEqual(4);
    expect(text.phases, text.lessonId).toEqual(["use"]);
    expect(text.consecutive, text.lessonId).toBe(true);
    expect(text.beforeCheck, text.lessonId).toBe(true);
    expect(text.answersOffered, text.lessonId).toBe(true);
  }

  // The letter is shown in full, and a wrong pick names the line to reread.
  const wrong = await page.evaluate(() => {
    const lesson = getLesson("a2-gemeente-official");
    startLesson(lesson.id);
    const question = lesson.exercises.find((item) => item.readingText && item.answer === "10 مارچ سے پہلے");
    activeLearningRun = lesson.learning.runs.find((run) => run.id === question.runId);
    sessionQuestions = buildSessionQuestions(lesson);
    activeQuestionIndex = sessionQuestions.findIndex((item) => item.id === question.id);
    render();
    return question.options.find((option) => option !== question.answer);
  });
  const documentCard = page.locator(".document-question .practice-document");
  await expect(documentCard).toContainText("Gemeente Utrecht");
  await expect(documentCard).toContainText("u heeft een afspraak bij de gemeente op dinsdag 14 maart om 10 uur.");
  await expect(documentCard).toContainText("vul het formulier in en stuur het voor 10 maart terug.");
  await page.evaluate((option) => { chooseAnswer(option); checkAnswer(); }, wrong);
  await expect(page.locator(".quiz-feedback-panel.wrong")).toBeVisible();
  await expect(page.locator(".quiz-feedback-panel.wrong")).toContainText("10 مارچ سے پہلے");
});

test("word-order exercises accept both verb-second orders and nothing looser", async ({ page }) => {
  await openCleanApp(page);
  const results = await page.evaluate(() => {
    const build = (answer) => ({ type: "build", answer });
    return {
      hier: isAcceptedWordOrder(build("hier woon ik"), "ik woon hier"),
      morgen: isAcceptedWordOrder(build("ik ga morgen werken"), "morgen ga ik werken"),
      weekend: isAcceptedWordOrder(build("in het weekend ben ik thuis"), "ik ben in het weekend thuis"),
      punctuatedTile: isAcceptedWordOrder(build("ik ben vandaag ziek."), "vandaag ben ik ziek."),
      exact: isAcceptedWordOrder(build("ik woon hier"), "ik woon hier"),
      wrongVerbPlace: isAcceptedWordOrder(build("hier woon ik"), "hier ik woon"),
      objectHet: isAcceptedWordOrder(build("de verwarming doet het niet"), "het doet de verwarming niet"),
      question: isAcceptedWordOrder(build("waar woon je?"), "je woon waar?")
    };
  });
  expect(results).toEqual({
    hier: true, morgen: true, weekend: true, punctuatedTile: true, exact: true,
    wrongVerbPlace: false, objectHet: false, question: false
  });
});
