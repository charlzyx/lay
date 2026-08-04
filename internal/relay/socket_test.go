package relay

import "testing"

func TestGlobalByteBudgetIsAtomic(t *testing.T) {
	budget := &byteBudget{max: 10}
	if !budget.reserve(6) {
		t.Fatal("first reservation failed")
	}
	if budget.reserve(5) {
		t.Fatal("reservation exceeded global budget")
	}
	if got := budget.current(); got != 6 {
		t.Fatalf("used=%d", got)
	}
	budget.release(6)
	if got := budget.current(); got != 0 {
		t.Fatalf("used after release=%d", got)
	}
}
