import type { ReactNode } from 'react';
import '../../components/local/demo.css';
import '../contributor.css';
import Session from '../Session';

export const metadata = { title: 'Context Router · Synthetic profiles', icons: { icon: 'data:,' } };

export default function Root({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Session>{children}</Session>
      </body>
    </html>
  );
}
