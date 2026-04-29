export function generateJiraRank(sequence: number): string {
  const padded = String(sequence).padStart(5, '0');
  return `0|i${padded}:`;
}

export function getHighestRank(ranks: string[]): string {
  if (ranks.length === 0) return generateJiraRank(1);
  
  const numericValues = ranks
    .filter(r => r && r.startsWith('0|i'))
    .map(r => {
      const match = r.match(/0\|i(\d+)(?:\.\d+)?:/);
      return match ? parseInt(match[1], 10) : 0;
    });
  
  if (numericValues.length === 0) return generateJiraRank(1);
  
  const maxSequence = Math.max(...numericValues);
  return generateJiraRank(maxSequence + 1);
}

export function calculateRankBetween(beforeRank: string | null, afterRank: string | null): string {
  if (!beforeRank) {
    if (!afterRank) return generateJiraRank(1);
    const match = afterRank.match(/0\|i(\d+)(?:\.\d+)?:/);
    if (match) {
      const seq = parseInt(match[1], 10);
      return seq > 1 ? generateJiraRank(seq - 1) : generateJiraRank(1);
    }
    return generateJiraRank(1);
  }
  
  if (!afterRank) {
    const match = beforeRank.match(/0\|i(\d+)(?:\.\d+)?:/);
    if (match) {
      const seq = parseInt(match[1], 10);
      return generateJiraRank(seq + 100);
    }
    return generateJiraRank(101);
  }
  
  const beforeMatch = beforeRank.match(/0\|i(\d+)(?:\.\d+)?:/);
  const afterMatch = afterRank.match(/0\|i(\d+)(?:\.\d+)?:/);
  
  if (!beforeMatch || !afterMatch) {
    return generateJiraRank(1);
  }
  
  const beforeSeq = parseInt(beforeMatch[1], 10);
  const afterSeq = parseInt(afterMatch[1], 10);
  
  if (afterSeq > beforeSeq + 1) {
    const midSeq = Math.floor((beforeSeq + afterSeq) / 2);
    return generateJiraRank(midSeq);
  }
  
  const midDecimal = (beforeSeq + afterSeq) / 2;
  if (midDecimal !== Math.floor(midDecimal)) {
    const wholePart = Math.floor(midDecimal);
    const decimalPart = midDecimal - wholePart;
    return `0|i${String(wholePart).padStart(5, '0')}.${String(decimalPart).replace('0.', '')}:`;
  }
  
  return generateJiraRank(beforeSeq + 1);
}
