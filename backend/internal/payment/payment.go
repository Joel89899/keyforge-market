// Package payment defines how checkout charges a buyer, and a simulated provider that never
// moves real money.
//
// Checkout depends only on the Provider interface. A real provider (for example Stripe in test
// mode) would implement it; see docs/decisions.md for why that would also change how keys are held.
package payment

import "context"

type Card struct {
	Number   string // digits only
	ExpMonth int
	ExpYear  int
	CVC      string
}

func (c Card) Last4() string {
	if len(c.Number) < 4 {
		return ""
	}
	return c.Number[len(c.Number)-4:]
}

type Result struct {
	Approved      bool
	DeclineReason string // set when not approved
}

type Provider interface {
	// Charge attempts to take amountCents (EUR) from card. A decline is a Result, not an error;
	// an error means the provider could not be reached or failed.
	Charge(ctx context.Context, amountCents int, card Card) (Result, error)
	// Name is recorded with each payment.
	Name() string
}

// Simulated test cards, following the convention payment providers use for their test modes.
const (
	CardApprove = "4242424242424242"
	CardDecline = "4000000000000002"
)

// IsTestCard reports whether number is one of the simulated cards. Checkout refuses any other
// number before charging, so nothing that looks like a real card is ever processed or stored.
func IsTestCard(number string) bool { return number == CardApprove || number == CardDecline }

type Simulated struct{}

func (Simulated) Name() string { return "simulated" }

func (Simulated) Charge(_ context.Context, _ int, card Card) (Result, error) {
	if card.Number == CardApprove {
		return Result{Approved: true}, nil
	}
	return Result{Approved: false, DeclineReason: "card_declined"}, nil
}
