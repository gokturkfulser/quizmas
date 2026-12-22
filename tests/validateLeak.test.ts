import { describe, expect, it } from 'vitest';
import { answerInQuestion } from '../scripts/validate-questions.js';

describe('validate-questions: cevap sızıntısı', () => {
  it('doğru cevap (normalize) soru metninde kelime olarak geçiyorsa yakalar', () => {
    expect(answerInQuestion('NBA\'de Chicago Bulls hangi şehrin takımıdır?', 'Chicago')).toBe(true);
    expect(answerInQuestion('Kirby oyunlarında pembe kahramanın adı nedir?', 'Kirby')).toBe(true);
    expect(answerInQuestion('2000\'lerde İşler Güçler\'de Ahmet Kural kimi oynadı?', 'Ahmet Kural')).toBe(true);
  });
  it('kelimenin parçası ya da başka cevaplar sızıntı sayılmaz', () => {
    expect(answerInQuestion('Romanya\'nın başkenti neresidir?', 'Roma')).toBe(false);
    expect(answerInQuestion('Titanik filminin yönetmeni kimdir?', 'James Cameron')).toBe(false);
    expect(answerInQuestion('Su hangi elementlerden oluşur?', 'H')).toBe(false);
  });
});
