import { LegalScreen } from '@/features/legal/LegalScreen';
import { PRIVACY } from '@/features/legal/texts';

export default function PrivacyScreen() {
  return <LegalScreen title="プライバシーポリシー" sections={PRIVACY} />;
}
