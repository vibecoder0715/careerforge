import { expect, it } from 'vitest';
import { localBackend as player, importCartridge } from '../static/app-ui/src/localBackend';

it('loads all eleven local simulations, enforces live AI for dialogue, and returns zero_activity for idle shifts', async () => {
  const { cartridges } = await player.getWorkspaceState();
  expect(cartridges).toHaveLength(11);
  for (const { id: cartridgeId } of cartridges) {
    const c = await player.getCartridge({ cartridgeId });
    expect(importCartridge(c).id).toBe(cartridgeId);
    await expect(player.npcRespond({ cartridgeId, npcId: c.inobCharacters[0].id, userText: 'help' })).rejects.toThrow(/Live AI brain required/i);
    const score = await player.evaluateAttempt({ cartridgeId });
    expect(score.overallScore).toBe(0);
    expect(score.layer2Source).toBe('zero_activity');
    expect(score.layer1.perTask).toHaveLength(c.tasks.length);
  }
});

import { SimStore } from '../static/app-ui/src/os/vfsStore';
import { evaluateNow } from '../static/app-ui/src/evaluator/deterministicRunner';
import { evaluatePredicate } from '../src/shared/evaluation';
import { agentConfigs, CAREERFORGE_URL, mcpBuildPrompt } from '../static/app-ui/src/prompts';
import { searchResources } from '../src/mcp/actions';

it('keeps seeded headings unearned until the trainee fills that section', () => {
  const key = 'vfs:/Brief.md';
  const seed = '## ROI targets\n- \n## Other';
  const check = value => evaluatePredicate({stateKey:key,operator:'contains',expectedValue:'ROI'}, {[key]:value}, [], {[key]:seed}).passed;
  expect(check(seed)).toBe(false);
  expect(check(seed + '\nUnrelated update')).toBe(false);
  expect(check(seed.replace('- ', '- 20 percent lift from renewals'))).toBe(true);
});

it('credits actual dialogue, pitch and edits in immediate Layer-1 scores and requires live AI for final grading', async () => {
  const c = structuredClone((await player.getCartridge({cartridgeId:'tpl-occ-02-biz-sales-hr'})));
  const npc = c.inobCharacters[0];
  c.id = 'test-live-shift';
  c.tasks.push({ ...c.tasks[0], id:'talk', title:'Discuss terms', dependsOn:[], triggerEvent:'inob:dialogue_turn',
    completionPredicate:{stateKey:'inob:' + npc.id + '.turns', operator:'gte', expectedValue:1} });
  c.tasks.forEach((t,i) => { t.weight = [40,40,20][i]; });
  importCartridge(c);
  const store = new SimStore(c);
  store.start();
  store.npcSpeaks(npc.id,'Welcome');
  expect(evaluateNow(c,store).deterministicScore).toBe(0);
  store.recordDialogue(npc.id,'What is the cap?', 'Check the approved terms.', npc.initialMood);
  expect(evaluateNow(c,store).deterministicScore).toBe(20);
  store.completePitch({transcript:'',durationSec:0,slidesCovered:0});
  expect(store.getState().presenter.completed).toBe(false);
  store.completePitch({transcript:'We should protect our margin.',durationSec:15,slidesCovered:2});
  expect(evaluateNow(c,store).perTask[1].predicatePassed).toBe(true);
  store.saveFile('/workspace/hr/Role_Scorecard.md','Approved terms are 15%');
  const { eventLog, stateMap, dialogue } = store.getState();
  const live = evaluateNow(c,store);
  expect(live.deterministicScore).toBe(100);
  await expect(player.evaluateAttempt({ cartridgeId: c.id, eventLog, stateMap, dialogue })).rejects.toThrow(/Live AI evaluation required/i);
});

it('exposes the correct MCP configuration and searchable rules', () => {
  const config = JSON.parse(agentConfigs(CAREERFORGE_URL)[0].snippet);
  expect(config.mcpServers.careerforge.args).toEqual(['-y','mcp-remote',CAREERFORGE_URL]);
  expect(mcpBuildPrompt({mcpUrl:CAREERFORGE_URL,draftId:'draft_123'})).toContain('resumeDraftId=draft_123');
  expect(searchResources({query:'propLayout'}).total).toBeGreaterThan(0);
  expect(searchResources({query:'deal_bell'}).total).toBeGreaterThan(0);
});
