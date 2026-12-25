import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const adminUsers = read('./src/components/AdminUsers.tsx')
const ui = read('./src/components/ui.tsx')

test('AdminUsers renders the ConfirmModal returned by useConfirm', () => {
  assert.ok(adminUsers.includes('const { confirm, ConfirmModal } = useConfirm()'))
  assert.ok(adminUsers.includes('{ConfirmModal}'), 'the confirm dialog is mounted in the page')
})

test('ConfirmModal is keyboard-safe and defaults focus to cancel for destructive actions', () => {
  assert.ok(ui.includes("e.key === 'Escape'"), 'Escape closes the dialog')
  assert.ok(ui.includes("key !== 'Tab'") || ui.includes("key === 'Tab'"), 'Tab is trapped in the dialog')
  assert.ok(ui.includes('cancelRef'), 'cancel button is focused by default')
  assert.ok(!ui.includes('disabled={loading} autoFocus>'), 'destructive confirm is not autofocus')
})
