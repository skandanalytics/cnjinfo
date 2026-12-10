"""Dish-level price and availability rules shared by the menu API, cart and the pricing service."""
from decimal import ROUND_HALF_UP, Decimal

from django.utils import timezone

from .models import DishDiscount

CENT = Decimal("0.01")


def money(value):
    return Decimal(value).quantize(CENT, rounding=ROUND_HALF_UP)


def unit_discount(base_price, discount):
    """Discount amount per unit on the dish's base price (customizations are never discounted)."""
    if discount.discount_type == DishDiscount.Type.PERCENT:
        amount = money(base_price * discount.value / 100)
    else:
        amount = money(discount.value)
    return min(amount, money(base_price))


def current_discount(food, now=None):
    """The single discount applied to the dish right now: the best active one in its validity window.
    Discounts never stack (creation rules also prevent overlapping active windows)."""
    now = now or timezone.now()
    best, best_amount = None, Decimal("0")
    for d in food.discounts.all():
        if d.is_active and d.valid_from <= now <= d.valid_to:
            amount = unit_discount(food.price, d)
            if amount > best_amount:
                best, best_amount = d, amount
    return best, best_amount


def inventory_of(food):
    return getattr(food, "inventory", None)  # None when the dish has no stock record (untracked)


def stock_status(food):
    """Foodie uses unlimited dish stock; never mark dishes out of stock due to quantity."""
    return "IN_STOCK"


def _override_cache_key(food_id):
    return f"dish_manual_override:{food_id}"


def is_dish_manually_overridden(food):
    from django.core.cache import cache
    return bool(cache.get(_override_cache_key(food.id), False))


def set_dish_manual_override(food, enabled: bool):
    from django.core.cache import cache
    if enabled:
        cache.set(_override_cache_key(food.id), True, timeout=86400)
    else:
        cache.delete(_override_cache_key(food.id))


def _menu_disabled_cache_key(food_id):
    return f"dish_menu_disabled:{food_id}"


def is_dish_menu_available(food):
    from django.core.cache import cache
    return not bool(cache.get(_menu_disabled_cache_key(food.id), False))


def set_dish_menu_available(food, enabled: bool):
    from django.core.cache import cache
    if enabled:
        cache.delete(_menu_disabled_cache_key(food.id))
    else:
        cache.set(_menu_disabled_cache_key(food.id), True, timeout=86400)


def is_orderable(food, now=None):
    """Visible, not out-of-stock, menu availability ON, and either category is open OR dish has manual override."""
    if not food.is_active or food.is_sold_out or not is_dish_menu_available(food):
        return False
    cat_avail = food.category.is_available_now(now) if getattr(food, "category_id", None) and food.category else True
    if cat_avail:
        return True
    return is_dish_manually_overridden(food)
