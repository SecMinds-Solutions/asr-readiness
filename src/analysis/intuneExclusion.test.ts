import { programFilesPathOfLength } from './fixtures/paths';
import { INTUNE_EXCLUSION_MAX_LENGTH, intuneExclusionProblem } from './intuneExclusion';


describe('intuneExclusionProblem', () => {
  it('accepts an ordinary path', () => {
    expect(intuneExclusionProblem('C:\\Program Files\\Contoso\\agent.exe')).toBeNull();
  });

  it(`accepts a path of exactly ${INTUNE_EXCLUSION_MAX_LENGTH} characters`, () => {
    expect(programFilesPathOfLength(INTUNE_EXCLUSION_MAX_LENGTH)).toHaveLength(INTUNE_EXCLUSION_MAX_LENGTH);
    expect(intuneExclusionProblem(programFilesPathOfLength(INTUNE_EXCLUSION_MAX_LENGTH))).toBeNull();
  });

  it(`refuses a path of ${INTUNE_EXCLUSION_MAX_LENGTH + 1} characters, one more than Intune takes`, () => {
    expect(intuneExclusionProblem(programFilesPathOfLength(1025))).toBe('it is 1025 characters long, more than 1024');
  });

  it.each(['|', '=', '>'])('refuses a path with %s, which Intune does not take', (character) => {
    expect(intuneExclusionProblem(`C:\\Program Files\\Con${character}toso\\agent.exe`)).toBe(`it contains ${character}`);
  });

  it('refuses an empty path', () => {
    expect(intuneExclusionProblem('')).toBe('it is empty');
  });
});
