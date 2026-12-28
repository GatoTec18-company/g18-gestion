import { Inter } from 'next/font/google';
import './globals.css';

const letra = Inter({ subsets: ['latin'], variable: '--letra', display: 'swap' });

export const metadata = {
  title: 'G18 Gestión',
  description: 'Gestión financiera de G18 Corporation SAS y Gatotec 18',
  applicationName: 'G18 Gestión',
  // En el iPhone: "Agregar a pantalla de inicio" la abre como app, a pantalla completa
  appleWebApp: { capable: true, title: 'G18', statusBarStyle: 'black-translucent' },
  formatDetection: { telephone: false },
};

export const viewport = {
  width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#111318',
};

export default function RootLayout({ children }) {
  return (
    <html lang="es" className={letra.variable}>
      <body>{children}</body>
    </html>
  );
}
