import { LegalScreen } from '@/features/legal/LegalScreen';
import { TERMS } from '@/features/legal/texts';

export default function TermsScreen() {
  return <LegalScreen title="利用規約" sections={TERMS} />;
}
