import React from 'react';
import {
  Clock,
  Compass,
  FlaskConical,
  MailPlus,
  MapPin,
  SlidersHorizontal,
} from 'lucide-react';

export type ScreenId = 'cockpit' | 'new' | 'queue' | 'offers' | 'settings';

export interface SidebarProps {
  activeScreen: ScreenId;
  onNavigate: (screen: ScreenId) => void;
  actionNeededCount: number;
  queuedCount: number;
}

interface NavItem {
  id: ScreenId;
  label: string;
  icon: React.ReactNode;
  badge?: number;
}

export function Sidebar({
  activeScreen,
  onNavigate,
  actionNeededCount,
  queuedCount,
}: SidebarProps): React.ReactElement {
  const items: NavItem[] = [
    {
      id: 'cockpit',
      label: 'Cockpit',
      icon: <MapPin size={19} strokeWidth={2} />,
      badge: actionNeededCount > 0 ? actionNeededCount : undefined,
    },
    {
      id: 'new',
      label: 'Nouveau & Programmer',
      icon: <MailPlus size={19} strokeWidth={2} />,
    },
    {
      id: 'queue',
      label: 'File & Synchro',
      icon: <Clock size={19} strokeWidth={2} />,
      badge: queuedCount > 0 ? queuedCount : undefined,
    },
    {
      id: 'offers',
      label: "Labo d'Offres",
      icon: <FlaskConical size={19} strokeWidth={2} />,
    },
    {
      id: 'settings',
      label: 'API & Réglages',
      icon: <SlidersHorizontal size={19} strokeWidth={2} />,
    },
  ];

  return (
    <div className="rail">
      <aside className="lateral" aria-label="Navigation principale MailMap">
        <div className="lateral-marque">
          <span className="lateral-logo" aria-hidden="true">
            <Compass size={22} strokeWidth={2.2} />
          </span>
          <div className="lateral-titre">
            <strong>MailMap</strong>
            <span>Cockpit Minuit · 94</span>
          </div>
        </div>

        <nav className="lateral-nav">
          {items.map((item) => {
            const isCurrent = activeScreen === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className="lateral-btn"
                aria-current={isCurrent ? 'page' : undefined}
                title={item.label}
                onClick={() => onNavigate(item.id)}
              >
                <span className="lateral-icone">
                  {item.icon}
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="lateral-point" aria-hidden="true" />
                  )}
                </span>
                <span className="lateral-nom">{item.label}</span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span className="lateral-pastille">{item.badge}</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="lateral-pied">
          <span className="lateral-icone" style={{ color: 'var(--texte-2)', fontSize: '0.7rem' }}>
            v1
          </span>
          <span className="lateral-nom discret">Local SQLite · Ivry</span>
        </div>
      </aside>
    </div>
  );
}

export default Sidebar;
