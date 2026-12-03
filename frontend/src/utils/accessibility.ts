// uni-app H5 renders custom elements; add the native keyboard semantics they lack.
export function installAccessibility(){
  if(typeof document==='undefined')return;
  const controls='uni-button,uni-picker,.uni-modal__btn,.uni-actionsheet__cell,.uni-page-head-hd,.uni-picker-action,.uni-picker-select .uni-picker-item';
  let previousFocus:HTMLElement|null=null;
  document.addEventListener('focusin',event=>{const target=event.target as HTMLElement;if(!target.closest('[role=dialog]'))previousFocus=target;});
  const keepInputVisible=()=>{
    const input=document.activeElement;
    if(!(input instanceof HTMLInputElement||input instanceof HTMLTextAreaElement)||innerWidth>700&&!matchMedia('(pointer:coarse)').matches)return;
    requestAnimationFrame(()=>{const rect=input.getBoundingClientRect(),height=window.visualViewport?.height||innerHeight;if(rect.top<44||rect.bottom>height-16)input.scrollIntoView({block:'center',inline:'nearest'});});
  };
  document.addEventListener('focusin',keepInputVisible);
  window.addEventListener('resize',keepInputVisible);
  window.visualViewport?.addEventListener('resize',keepInputVisible);
  const enhance=(root:ParentNode)=>{
    const selector=controls+',uni-input,uni-textarea,.uni-modal';
    const elements=Array.from(root.querySelectorAll<HTMLElement>(selector));
    if(root instanceof HTMLElement&&root.matches(selector))elements.unshift(root);
    elements.filter(element=>element.matches(controls)).forEach(element=>{
      element.setAttribute('role','button');element.tabIndex=element.hasAttribute('disabled')?-1:0;element.setAttribute('aria-disabled',String(element.hasAttribute('disabled')));
      if(element.matches('.uni-page-head-hd'))element.setAttribute('aria-label','返回');
      if(element.tagName==='UNI-PICKER'&&!element.hasAttribute('aria-label'))element.setAttribute('aria-label',element.querySelector('.filter-select,.input,.select,.custom-type,.type-selector,.link')?.textContent?.trim()||'选择');
    });
    elements.filter(element=>element.matches('uni-input,uni-textarea')).forEach(element=>{
      const input=element.querySelector('input,textarea');
      const label=element.getAttribute('aria-label')||element.closest('.field')?.querySelector('.label,uni-text')?.textContent;
      if(input&&label)input.setAttribute('aria-label',label.trim());
      if(input&&element.hasAttribute('readonly'))input.setAttribute('readonly','');
    });
    elements.filter(element=>element.matches('.uni-modal')).forEach(element=>{element.setAttribute('role','dialog');element.setAttribute('aria-modal','true');element.setAttribute('aria-label',element.querySelector('.uni-modal__title')?.textContent||'确认');});
  };
  enhance(document);
  new MutationObserver(records=>{for(const record of records){if(record.type==='attributes'){const element=record.target as HTMLElement;if(element.matches(controls)){element.tabIndex=element.hasAttribute('disabled')?-1:0;element.setAttribute('aria-disabled',String(element.hasAttribute('disabled')));}}for(const node of record.addedNodes)if(node instanceof Element)enhance(node.matches('input,textarea')?node.closest('uni-input,uni-textarea')||node:node);for(const node of record.removedNodes)if(node instanceof Element&&(node.matches('[role=dialog]')||node.querySelector('[role=dialog]'))&&previousFocus?.isConnected)previousFocus.focus({preventScroll:true});}}).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled']});
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&!event.defaultPrevented){const dialog=Array.from(document.querySelectorAll<HTMLElement>('[role=dialog]')).filter(element=>element.getClientRects().length).pop();const close=dialog?.querySelector<HTMLElement>('.dialog-close,.uni-modal__btn_default');if(close){event.preventDefault();close.click();}}
    if(event.key==='Tab'&&!event.defaultPrevented){
      const dialog=Array.from(document.querySelectorAll<HTMLElement>('[role=dialog]')).filter(element=>element.getClientRects().length).pop();
      const nodes=dialog?Array.from(dialog.querySelectorAll<HTMLElement>('input,textarea,[tabindex="0"]')).filter(element=>!element.hasAttribute('disabled')&&element.getClientRects().length):[];
      if(nodes.length){const first=nodes[0],last=nodes[nodes.length-1];if(!dialog!.contains(document.activeElement)||event.shiftKey&&document.activeElement===first){event.preventDefault();(event.shiftKey?last:first).focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}}
    }
    if(event.defaultPrevented||!['Enter',' '].includes(event.key))return;
    const element=(event.target as HTMLElement).closest<HTMLElement>(controls);
    if(!element||event.target!==element||element.hasAttribute('disabled'))return;
    event.preventDefault();element.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,detail:1}));
  });
}
