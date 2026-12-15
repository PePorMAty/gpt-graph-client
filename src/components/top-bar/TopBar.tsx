import { NavLink, useLocation } from "react-router-dom";

import { LogoMark } from "../icons";
import { GraphSearchBox } from "./GraphSearchBox";
import { ExportMenu } from "./ExportMenu";
import { HelpMenu } from "./HelpMenu";
import { NotificationsMenu } from "./NotificationsMenu";
import styles from "./TopBar.module.css";

interface TopBarProps {
  /** Открыть модалку публикации графа по ссылке (пункт меню «Экспорт»). */
  onShare?: () => void;
  onManageAccess?: () => void;
  account?: string;
  onAccount?: () => void;
  showLibrary: boolean;
}

const TABS = [
  { to: "/", label: "Граф", end: true },
  { to: "/library", label: "Библиотека", end: false },
];

/**
 * Шапка приложения: логотип, разделы, поиск по графу и действия справа.
 * Живёт над роутером — видна на всех экранах, кроме страницы шар-ссылки.
 *
 * Поиск и экспорт относятся к графу на полотне, поэтому в библиотеке их нет:
 * искать там нечего, а выгрузить можно любой граф из списка — своей кнопкой
 * в его карточке.
 */
export const TopBar = ({ onShare, onManageAccess, account, onAccount, showLibrary }: TopBarProps) => {
  const { pathname } = useLocation();
  const onCanvas = pathname === "/";

  return (
  <header className={styles.bar}>
    <div className={styles.left}>
      <div className={styles.logo}>
        <LogoMark size={26} className={styles.logoMark} />
        {/* В две строки: «Граф производства» одной строкой отодвигало бы
            вкладки, а шапка и так тесная. */}
        <span className={styles.logoText}>
          Граф
          <br />
          производства
        </span>
      </div>

      <nav className={styles.tabs}>
        {TABS.filter((tab) => tab.to !== "/library" || showLibrary).map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={tab.end}
            className={({ isActive }) =>
              `${styles.tab} ${isActive ? styles.tabActive : ""}`
            }
          >
            {tab.label}
          </NavLink>
        ))}
      </nav>
    </div>

    <div className={styles.center}>{onCanvas && <GraphSearchBox />}</div>

    <div className={styles.right}>
      {onCanvas && onShare && <ExportMenu onShare={onShare} />}
      {onCanvas && onManageAccess && (
        <button type="button" className={styles.account} onClick={onManageAccess}>Доступ к графу</button>
      )}
      <HelpMenu />
      <NotificationsMenu />
      {account && <button type="button" className={styles.account} onClick={onAccount}>{account}</button>}
    </div>
  </header>
  );
};
