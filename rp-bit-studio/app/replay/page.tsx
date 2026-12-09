import type { Metadata } from 'next';
import { Workspace } from '../../components/Workspace';

export const metadata: Metadata = { title: 'Phát lại' };

export default function ReplayPage() {
  return <Workspace mode="replay"/>;
}
