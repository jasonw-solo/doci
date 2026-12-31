// 皮肤切换（M4-T6，design §2.4.6）：只改 html 元素的两个 dataset 字段，
// 不重建 DOM、不碰正文，所以切换在同一帧完成且不影响内容、滚动与光标。
// 规则与 internal/theme 的 Resolve/Normalize 一一对应（两边各有测试）。

export const SKIN_IDS = ["win11-light", "win11-dark", "fluent2", "carbon"];
export const DEFAULT_SKIN = "win11-light";
// 固有深色的皮肤：锁定它时即使系统浅色也保持深色。
const DARK_SKINS = new Set(["win11-dark", "carbon"]);

/**
 * 未知或空 id 回落到默认皮肤（R-5.6.7）。
 * @param {string} id 皮肤 id
 * @returns {string} 可用的皮肤 id
 */
export function normalizeSkin(id) {
  return SKIN_IDS.includes(id) ? id : DEFAULT_SKIN;
}

/**
 * 计算应写到 html 上的皮肤与明暗模式。
 * @param {{skin: string, followSystem: boolean, systemDark: boolean}} input 当前偏好与系统明暗
 * @returns {{skin: string, mode: "light"|"dark"}}
 */
export function resolveSkin({ skin, followSystem, systemDark }) {
  if (followSystem) {
    return systemDark
      ? { skin: "win11-dark", mode: "dark" }
      : { skin: "win11-light", mode: "light" };
  }
  const chosen = normalizeSkin(skin);
  return { skin: chosen, mode: DARK_SKINS.has(chosen) ? "dark" : "light" };
}

/**
 * 建皮肤控制器。
 * @param {object} options
 * @param {object} options.api ipc 对象，只用 `api.prefs`
 * @param {HTMLElement} [options.root] 写 dataset 的元素，默认 html
 * @param {MediaQueryList} [options.media] 系统明暗查询，测试可注入
 */
export function createTheme({ api, root = document.documentElement, media }) {
  const query = media ?? window.matchMedia("(prefers-color-scheme: dark)");
  let prefs = { skin: DEFAULT_SKIN, followSystem: true };
  let applied = { skin: DEFAULT_SKIN, mode: "light" };

  const systemDark = () => query.matches === true;

  const apply = (choice) => {
    applied = choice;
    root.dataset.skin = choice.skin;
    root.dataset.mode = choice.mode;
    return choice;
  };

  /** 读回偏好并应用；读失败不改已应用的皮肤（首帧由媒体查询兜底）。 */
  async function load() {
    try {
      const reply = await api.prefs.get();
      if (reply.ok) {
        prefs = {
          skin: normalizeSkin(reply.skin),
          followSystem: reply.followSystem !== false,
        };
      }
    } catch (err) {
      console.warn("皮肤偏好读取失败", err);
    }
    return apply(resolveSkin({ ...prefs, systemDark: systemDark() }));
  }

  /**
   * 锁定一套皮肤（关闭跟随系统）。先换肤再落盘，落盘失败不影响本次切换。
   * @param {string} skin 皮肤 id
   */
  async function setSkin(skin) {
    const chosen = normalizeSkin(skin);
    const started = performance.now();
    apply(resolveSkin({ skin: chosen, followSystem: false, systemDark: systemDark() }));
    const ms = performance.now() - started;
    prefs = { skin: chosen, followSystem: false };
    const reply = await api.prefs.set(chosen, false);
    return { ...applied, ms, persisted: reply.ok === true };
  }

  /**
   * 打开/关闭跟随系统。
   * @param {boolean} follow 是否跟随系统明暗
   */
  async function setFollowSystem(follow) {
    const started = performance.now();
    prefs = { ...prefs, followSystem: follow === true };
    apply(resolveSkin({ ...prefs, systemDark: systemDark() }));
    const ms = performance.now() - started;
    const reply = await api.prefs.set(prefs.skin, prefs.followSystem);
    return { ...applied, ms, persisted: reply.ok === true };
  }

  query.addEventListener?.("change", () => {
    if (prefs.followSystem) {
      apply(resolveSkin({ ...prefs, systemDark: systemDark() }));
    }
  });

  return {
    load,
    setSkin,
    setFollowSystem,
    choice: () => ({ ...applied }),
    prefs: () => ({ ...prefs }),
    systemDark,
  };
}