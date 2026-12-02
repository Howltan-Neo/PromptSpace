// Run with Ego Lite in a page where the workspace draft queue is accessible.
export async function checkDraftFilters(page) {
  const selector = '.capture-job-tools .segmented button';
  await page.waitForSelector(selector + '[data-value="recent"]');

  async function checkLayout(label) {
    const issues = await page.evaluate(selector => {
      const buttons = [...document.querySelectorAll(selector)];
      if (buttons.length !== 2) return ['expected two filters'];
      const boxes = buttons.map(button => button.getBoundingClientRect());
      const labelsFit = buttons.every((button, index) => {
        const range = document.createRange();
        range.selectNodeContents(button);
        const text = range.getBoundingClientRect();
        const box = boxes[index];
        return text.width > 0 && text.left >= box.left + 2 && text.right <= box.right - 2 &&
          text.top >= box.top && text.bottom <= box.bottom;
      });
      const intersects = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      const batch = document.querySelector('.capture-job-tools > .button').getBoundingClientRect();
      const issues = [];
      if (!labelsFit) issues.push('filter label overflows its button');
      if (intersects(boxes[0], boxes[1]) || boxes.some(box => intersects(box, batch))) issues.push('filter and batch controls overlap');
      if (matchMedia('(pointer: coarse)').matches && boxes.some(box => box.height < 44)) issues.push('touch target is too short');
      return issues;
    }, selector);
    if (issues.length) throw new Error(label + ': ' + issues.join(', '));
  }

  await checkLayout('Initial state');
  await page.click(selector + '[data-value="removed"]', {label:'查看已移除草稿'});
  await page.waitForSelector(selector + '[data-value="removed"][aria-pressed="true"]');
  await checkLayout('Removed records');
  await page.press(selector + '[data-value="recent"]', 'Enter');
  await page.waitForSelector(selector + '[data-value="recent"][aria-pressed="true"]');
  await checkLayout('Recent records');
}
