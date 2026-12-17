import {
  disable as disableAutostart,
  enable as enableAutostart,
  isEnabled as isAutostartEnabled,
} from "@tauri-apps/plugin-autostart";
import {
  PICKABLE_SOUNDS,
  SOUNDS,
  addCustomAudio,
  getSoundName,
  getUploadedAudios,
  isUploadedSound,
  previewSound,
  removeCustomAudio,
  setVolume as setAudioVolume,
  stopPreviewSound,
  tone,
} from "../core/audio.js";
import {
  saveState,
  setLaunchAtStartup,
  setRingDuration,
  setSound,
  setVolume as setStateVolume,
  state,
} from "../core/store.js";
import { escapeHtml, qs, qsa } from "../utils/dom.js";
import { formatTimerLength } from "../utils/time.js";
import { showToast } from "./toast.js";

export function createSettingsDialog({ onSoundChanged }) {
  const scrim = qs("#settingsScrim");
  const volumeInput = qs("#settingsVolume");
  const grid = qs("#settingsSoundGrid");
  const allSettingsTabs = qsa(".settings-tab");
  const allSettingsSections = qsa(".settings-section");
  const settingsScroll = qs("#settingsScroll");
  const autostartSwitch = qs("#settingsAutostart");
  const autostartDescription = qs("#autostartDescription");
  const isDesktopRuntime = "__TAURI_INTERNALS__" in window;
  let previewingSoundId = null;
  let activeSettingsTab = isDesktopRuntime ? "general" : "sound";
  let scrollLockedUntil = 0;
  let scrollFrame = 0;
  let scrollUnlockTimer = 0;
  let autostartBusy = false;
  let autostartError = "";

  if (!isDesktopRuntime) {
    qs("#settingsTabGeneral").hidden = true;
    qs("#settingsGeneral").hidden = true;
  }

  bindEvents();

  function bindEvents() {
    qs("#settingsOpen").addEventListener("click", open);
    qs("#settingsClose").addEventListener("click", close);
    qs("#settingsCloseButton").addEventListener("click", close);
    scrim.addEventListener("click", (event) => {
      if (event.target === scrim) close();
    });

    allSettingsTabs.forEach((tab) => {
      tab.addEventListener("click", () =>
        scrollToSettings(tab.dataset.settingsTab),
      );
    });
    qs("#settingsTabs").addEventListener("keydown", (event) => {
      const settingsTabs = getSettingsTabs();
      const currentIndex = settingsTabs.indexOf(
        event.target.closest(".settings-tab"),
      );
      if (currentIndex < 0) return;

      let nextIndex = currentIndex;
      if (event.key === "ArrowRight")
        nextIndex = (currentIndex + 1) % settingsTabs.length;
      else if (event.key === "ArrowLeft")
        nextIndex =
          (currentIndex - 1 + settingsTabs.length) % settingsTabs.length;
      else if (event.key === "Home") nextIndex = 0;
      else if (event.key === "End") nextIndex = settingsTabs.length - 1;
      else return;

      event.preventDefault();
      const nextTab = settingsTabs[nextIndex];
      scrollToSettings(nextTab.dataset.settingsTab);
      nextTab.focus();
    });
    settingsScroll.addEventListener(
      "scroll",
      () => {
        if (scrollFrame) return;
        scrollFrame = window.requestAnimationFrame(() => {
          scrollFrame = 0;
          syncTabFromScroll();
        });
      },
      { passive: true },
    );
    ["wheel", "touchstart", "pointerdown", "keydown"].forEach((eventName) => {
      settingsScroll.addEventListener(eventName, clearScrollLock, {
        passive: true,
      });
    });
    settingsScroll.addEventListener("scrollend", () => {
      clearScrollLock();
      syncTabFromScroll();
    });

    autostartSwitch.addEventListener("click", toggleAutostart);

    grid.addEventListener("click", (event) => {
      const removeButton = event.target.closest(".settings-sound-remove");
      if (removeButton) {
        removeUploadedSound(removeButton.dataset.removeSound);
        return;
      }
      const button = event.target.closest(".settings-sound");
      if (!button) return;
      togglePreview(button.dataset.sound);
    });

    qs("#settingsUploadBtn").addEventListener("click", chooseCustomAudio);

    volumeInput.addEventListener("input", () => {
      setStateVolume(Number(volumeInput.value) / 100);
      setAudioVolume(state.volume);
      saveState();
    });
    volumeInput.addEventListener("change", () => {
      tone(880, 0.22, 0.35, { type: "triangle" });
    });

    qsa(".duration-inputs").forEach((group) => {
      qsa("input", group).forEach((input) => {
        input.addEventListener("input", () => {
          const kind = group.dataset.duration;
          setRingDuration(kind, readDuration(kind));
          saveState();
          renderDurationPreview(kind);
        });
      });
    });
  }

  function open() {
    stopPreview();
    renderSounds();
    renderDurations();
    renderAutostart();
    scrim.classList.add("is-open");
    qs("#settingsOpen").setAttribute("aria-expanded", "true");
    window.requestAnimationFrame(() => {
      scrollToSettings(activeSettingsTab, { smooth: false });
    });
  }

  function close() {
    stopPreview();
    clearScrollLock();
    scrim.classList.remove("is-open");
    qs("#settingsOpen").setAttribute("aria-expanded", "false");
  }

  function initialize() {
    setAudioVolume(state.volume);
    volumeInput.value = Math.round(state.volume * 100);
    renderSounds();
    renderDurations();
    renderAutostart();
    void syncAutostartPreference();
  }

  function clearScrollLock() {
    scrollLockedUntil = 0;
    window.clearTimeout(scrollUnlockTimer);
  }

  function getSettingsTabs() {
    return allSettingsTabs.filter((tab) => !tab.hidden);
  }

  function getSettingsSections() {
    return allSettingsSections.filter((section) => !section.hidden);
  }

  function setActiveSettingsTab(tabName) {
    if (!getSettingsTabs().some((tab) => tab.dataset.settingsTab === tabName))
      return;
    activeSettingsTab = tabName;
    allSettingsTabs.forEach((tab) => {
      const selected = tab.dataset.settingsTab === tabName;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
    });
  }

  function scrollToSettings(tabName, { smooth = true } = {}) {
    const section = getSettingsSections().find(
      (item) => item.dataset.settingsSection === tabName,
    );
    if (!section) return;

    setActiveSettingsTab(tabName);
    if (!scrim.classList.contains("is-open")) return;

    const top = section.offsetTop;
    if (Math.abs(settingsScroll.scrollTop - top) < 2) {
      clearScrollLock();
      return;
    }

    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const shouldAnimate = smooth && !reduceMotion;
    if (shouldAnimate) {
      window.clearTimeout(scrollUnlockTimer);
      scrollLockedUntil = performance.now() + 600;
      scrollUnlockTimer = window.setTimeout(() => {
        clearScrollLock();
        syncTabFromScroll();
      }, 620);
    } else {
      clearScrollLock();
    }
    settingsScroll.scrollTo({
      top,
      behavior: shouldAnimate ? "smooth" : "auto",
    });
  }

  function syncTabFromScroll() {
    if (
      !scrim.classList.contains("is-open") ||
      performance.now() < scrollLockedUntil
    )
      return;

    const settingsSections = getSettingsSections();
    if (!settingsSections.length) return;
    const atBottom =
      settingsScroll.scrollTop + settingsScroll.clientHeight >=
      settingsScroll.scrollHeight - 4;
    let currentTab =
      settingsSections[settingsSections.length - 1].dataset.settingsSection;
    if (!atBottom) {
      const probe =
        settingsScroll.scrollTop + settingsScroll.clientHeight * 0.35;
      currentTab = settingsSections[0].dataset.settingsSection;
      settingsSections.forEach((section) => {
        if (section.offsetTop <= probe)
          currentTab = section.dataset.settingsSection;
      });
    }
    setActiveSettingsTab(currentTab);
  }

  function renderAutostart() {
    autostartSwitch.setAttribute("aria-checked", String(state.launchAtStartup));
    autostartSwitch.disabled = autostartBusy;

    if (autostartError) {
      autostartDescription.textContent = autostartError;
    } else if (state.launchAtStartup) {
      autostartDescription.textContent = "登录系统后自动启动时刻，默认开启。";
    } else {
      autostartDescription.textContent = "开机后不会自动启动，可随时重新开启。";
    }
  }

  async function syncAutostartPreference() {
    if (!isDesktopRuntime) return;
    autostartBusy = true;
    autostartError = "";
    renderAutostart();
    try {
      const enabled = await isAutostartEnabled();
      if (enabled !== state.launchAtStartup) {
        if (state.launchAtStartup) await enableAutostart();
        else await disableAutostart();
      }
    } catch {
      autostartError = "系统自启动状态暂时不可用，请稍后重试。";
    } finally {
      autostartBusy = false;
      renderAutostart();
    }
  }

  async function toggleAutostart() {
    if (!isDesktopRuntime || autostartBusy) return;
    const nextEnabled = !state.launchAtStartup;
    autostartBusy = true;
    autostartError = "";
    renderAutostart();
    try {
      if (nextEnabled) await enableAutostart();
      else await disableAutostart();
      setLaunchAtStartup(nextEnabled);
      saveState();
      showToast(nextEnabled ? "已开启开机自启动" : "已关闭开机自启动");
    } catch {
      autostartError = "设置失败，请稍后重试。";
      showToast("无法修改开机自启动设置");
    } finally {
      autostartBusy = false;
      renderAutostart();
    }
  }

  function selectSound(soundId) {
    setSound(soundId);
    saveState();
    renderSounds();
    onSoundChanged(getSoundName(soundId));
  }

  function chooseCustomAudio() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "audio/*";
    input.multiple = true;
    input.addEventListener("change", () => {
      const tracks = [];
      [...(input.files || [])].forEach((file) => {
        if (file.size > 30 * 1024 * 1024) {
          showToast(`${file.name} 超过 30MB，已跳过`);
          return;
        }
        tracks.push(addCustomAudio(file));
      });
      if (!tracks.length) return;

      const latest = tracks[tracks.length - 1];
      selectSound(latest.id);
      startPreview(latest.id);
      showToast(`已上传 ${tracks.length} 个音频`);
    });
    input.click();
  }

  function togglePreview(soundId) {
    if (previewingSoundId === soundId) {
      stopPreview();
      renderSounds();
      return;
    }

    selectSound(soundId);
    startPreview(soundId);
  }

  function startPreview(soundId) {
    previewingSoundId = soundId;
    renderSounds();
    const started = previewSound(soundId, () => {
      if (previewingSoundId === soundId) {
        previewingSoundId = null;
        renderSounds();
      }
    });
    if (!started) {
      previewingSoundId = null;
      renderSounds();
      showToast("该提示音当前无法播放");
    }
  }

  function stopPreview() {
    stopPreviewSound();
    previewingSoundId = null;
  }

  function renderSounds() {
    const options = PICKABLE_SOUNDS.map((soundId) => ({
      id: soundId,
      name: SOUNDS[soundId].name,
    }));
    getUploadedAudios().forEach((track) => {
      options.push({ id: track.id, name: track.name });
    });

    grid.innerHTML = options
      .map(({ id, name }) => {
        const button =
          `<button class="settings-sound" type="button" data-sound="${id}" ` +
          `aria-pressed="${state.sound === id}" data-previewing="${previewingSoundId === id}">` +
          `${escapeHtml(name)}</button>`;
        if (!isUploadedSound(id)) return button;
        return (
          '<div class="settings-sound-item">' +
          button +
          `<button class="settings-sound-remove" type="button" data-remove-sound="${id}" ` +
          `aria-label="删除上传音频 ${escapeHtml(name)}">×</button>` +
          "</div>"
        );
      })
      .join("");
  }

  function removeUploadedSound(soundId) {
    if (!removeCustomAudio(soundId)) return;
    if (previewingSoundId === soundId) stopPreview();

    state.alarms.forEach((alarm) => {
      if (alarm.sound === soundId) alarm.sound = "bell";
    });
    if (state.sound === soundId) setSound("bell");
    saveState();
    renderSounds();
    onSoundChanged(getSoundName(state.sound));
    showToast("已删除上传音频");
  }

  function renderDurations() {
    renderDuration("alarm");
    renderDuration("timer");
  }

  function renderDuration(kind) {
    const duration =
      kind === "timer" ? state.timerRingDuration : state.alarmRingDuration;
    const prefix = kind === "timer" ? "timerRing" : "alarmRing";
    qs(`#${prefix}H`).value = Math.floor(duration / 3600);
    qs(`#${prefix}M`).value = Math.floor((duration % 3600) / 60);
    qs(`#${prefix}S`).value = duration % 60;
    renderDurationPreview(kind);
  }

  function readDuration(kind) {
    const prefix = kind === "timer" ? "timerRing" : "alarmRing";
    const hours = Math.max(
      0,
      Number.parseInt(qs(`#${prefix}H`).value, 10) || 0,
    );
    const minutes = Math.max(
      0,
      Number.parseInt(qs(`#${prefix}M`).value, 10) || 0,
    );
    const seconds = Math.max(
      0,
      Number.parseInt(qs(`#${prefix}S`).value, 10) || 0,
    );
    return hours * 3600 + minutes * 60 + seconds;
  }

  function renderDurationPreview(kind) {
    const duration =
      kind === "timer" ? state.timerRingDuration : state.alarmRingDuration;
    qs(
      kind === "timer" ? "#timerRingPreview" : "#alarmRingPreview",
    ).textContent = duration > 0 ? formatTimerLength(duration) : "不自动停止";
  }

  return {
    initialize,
    open,
    close,
    isOpen: () => scrim.classList.contains("is-open"),
  };
}
