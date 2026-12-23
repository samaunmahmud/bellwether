import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BrandMark } from './BrandMark';
import { Icon, type IconName } from './Icon';
import { LiveConditions } from './LiveConditions';
import { Photo } from './photos';

const HIGHLIGHTS: Array<{ icon: IconName; text: string }> = [
  { icon: 'outlook', text: '14-day heat stress, flystrike, tick and fluke risk for every group' },
  { icon: 'register', text: 'Holding register, medicine book and cabinet, ready for inspection' },
  { icon: 'people', text: 'Tasks and records shared with the people who work your farm' },
];

/** The full-screen photo and pitch, with a card for the form: log in, sign up and password reset. */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth">
      <Photo name="gate" className="photo--drift auth__photo" />
      <aside className="auth__scene">
        <div className="auth__scene-inner">
          <Link to="/" className="auth__brand">
            <BrandMark size={40} /> <span className="brand__word">Bellwether</span>
          </Link>
          <div className="auth__pitch">
            <h2>Know what the weather means for your animals, before it happens.</h2>
            <ul className="auth__highlights">
              {HIGHLIGHTS.map((h, i) => (
                <li key={h.text} style={{ ['--i' as string]: i }}>
                  <span className="auth__highlight-icon">
                    <Icon name={h.icon} size={18} />
                  </span>
                  {h.text}
                </li>
              ))}
            </ul>
          </div>
          <LiveConditions postcode="LA9 4DQ" place="Kendal, Cumbria" />
        </div>
      </aside>

      <section className="auth__panel">
        <div className="auth__card">{children}</div>
      </section>
    </div>
  );
}
