<script setup lang="ts">
import { onLaunch } from "@dcloudio/uni-app";
import { installSession } from './utils/session';

onLaunch(() => {
  // #ifdef H5
  installSession();
  // #endif
});
</script>

<style>
page {
  background: var(--background);
  color: var(--text);
}
</style>
